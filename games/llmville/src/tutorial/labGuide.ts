import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { RACK_CATALOG, STARTER_RACK_CATALOG_ID } from "@llmville/game/infrastructure/catalog";
import { TUTORIAL_TRAIN_BASE_MODEL_ID } from "@llmville/game/tutorial/tutorialProgress";
import { DEFAULT_STARTING_MONEY } from "@llmville/game/world/worldBootstrap";

import type { ReadyWorldViewModel } from "../runtime/worldViewModel";
import { engineActions } from "../runtime/gameEngine";
import { formatBindableKeyLabel } from "../settings/keybinds";
import { getAppSettingsSnapshot } from "../settings/settings";
import type { TabletNavState } from "../tablet/tablet";
import type { TabletAppId, TabletStoreTabId } from "../tablet/tabletIds";
import type { TutorialViewModel } from "./tutorialRuntime";

export interface LabGoalSelection {
  id: string | null;
  select: (id: string) => void;
}

interface LabGuideAction {
  label: string;
  action: () => void;
  detail?: string;
}

export interface LabGoal extends LabGuideAction {
  id: string;
  title: string;
  detail: string;
  done: boolean;
}

export interface LabGuideState {
  heading: string;
  title: string;
  detail: string;
  primary: LabGuideAction | null;
  choices?: readonly LabGuideAction[];
  controls?: readonly LabGuideAction[];
  goals?: readonly LabGoal[];
  goal?: LabGoal | undefined;
}

type GuideNav = Pick<TabletNavState, "closeMenu" | "openTabletApp" | "openMenu">;

const starterModel = getBaseModelDefinition(TUTORIAL_TRAIN_BASE_MODEL_ID)!;

export function labGuideState(world: ReadyWorldViewModel, tutorial: TutorialViewModel, nav: GuideNav, chosenGoal: string | null): LabGuideState {
  const { choice, step, select, isTouch } = tutorial;
  const open = (app: TabletAppId, storeTab?: TabletStoreTabId) => () => nav.openTabletApp(app, storeTab);
  const switchGuide = { label: "Change guide", action: () => select(null) };
  const skipGuide = { label: "Skip guide", action: () => select("skipped") };
  if (choice === null) {
    return {
      heading: "Quick start",
      title: "Choose your first job",
      detail: "One GPU is enough for either guide. You can switch at any time.",
      primary: null,
      choices: [
        { label: "Train", detail: "Collect data and fine-tune your first model.", action: () => select("train") },
        { label: "Serve", detail: "Earn from an existing base model, no training.", action: () => select("serve") },
      ],
      controls: [skipGuide],
    };
  }

  if (choice !== "skipped") {
    const heading = choice === "train" ? "Train · Quick start" : "Serve · Quick start";
    const guide = (title: string, detail: string, label: string, action: () => void): LabGuideState => ({
      heading, title, detail, primary: { label, action }, controls: [switchGuide, skipGuide],
    });
    switch (step) {
      case "buy_rack":
        return guide("Give your GPU a home", `You start with $${DEFAULT_STARTING_MONEY.toLocaleString()} on the shared datacenter floor. Buy a rack to start your lab.`, "Shop for a rack", open("store", "infrastructure"));
      case "place_rack": {
        const rack = RACK_CATALOG.find((entry) => (world.buildInventory[entry.id] ?? 0) > 0)?.id ?? STARTER_RACK_CATALOG_ID;
        const confirmKey = formatBindableKeyLabel(getAppSettingsSnapshot().keybinds.interact.primary);
        const confirm = isTouch ? "tap Place" : `press ${confirmKey} or click`;
        return guide("Place your rack", `Walk to a clear spot, then ${confirm}. The rack claims its footprint for your lab.`, "Place your rack", () => {
          world.engine.dispatch(engineActions.startPlacementDraft(rack));
          nav.closeMenu();
        });
      }
      case "buy_gpu":
        return guide("Buy one GPU", "The Sprout 60 is enough to start. You don't need a second card.", "Shop for GPUs", open("store", "hardware"));
      case "install_gpu":
        return guide("Install your GPU", "Open your rack, select Install on an empty slot, then choose the GPU you bought.", "Open your rack", () => {
          if (world.racks[0]) nav.openMenu({ type: "rack-config", rackId: world.racks[0].id });
        });
      case "collect_data":
        return guide("Collect your first dataset",
          `${Math.floor(world.dataTokens).toLocaleString()} / ${starterModel.requiredDataTokens.toLocaleString()} data tokens. Choose Collect data on your GPU and leave it running. The free starter model can collect books.`,
          "Open GPU jobs", open("inference"));
      case "assign_training":
        return guide("Assign your training GPU", "In GPU jobs, choose Train models for the same card. That card stops collecting while it trains.", "Open GPU jobs", open("inference"));
      case "start_training":
        return guide("Start your first fine-tune", `Choose Start fine-tune on ${starterModel.name}, review the data commitment, and start the run.`, "Open model library", open("models"));
      case "training":
        return guide("Your fine-tune is running", "Leave the card on Train models. The result will appear in the model deck under GPU jobs.", "Open GPU jobs", open("inference"));
      case "reveal":
        return guide("Your first fine-tune is ready", "Scroll to the model deck in GPU jobs and choose Reveal to see the result's stats.", "Open GPU jobs", open("inference"));
      case "choose_base":
        if (world.isTraining) return guide("Finish your running fine-tune", "The model library enables base serving once the current run finishes. Switching guides doesn't cancel it.", "Open GPU jobs", open("inference"));
        return guide("Choose a base model", `${starterModel.name} is free and fits one Sprout 60. Choose Serve base on an unlocked model that fits your installed GPU memory.`, "Open model library", open("models"));
      case "assign_serving":
        return guide("Put your base model to work", "In GPU jobs, assign your GPU to the base model. If your model needs more memory than one GPU has, assign more cards to it.", "Open GPU jobs", open("inference"));
      case "complete":
        return {
          heading,
          title: choice === "train" ? "Your first model is revealed" : "Your base model is earning",
          detail: choice === "train"
            ? "You've finished a fine-tune on one GPU. Check its stats in the model deck; you don't have to serve it to finish this guide."
            : "Your deployed base model is earning from served tokens. Keep its GPUs assigned to keep earning.",
          primary: { label: "Continue on your own", action: skipGuide.action },
          controls: [switchGuide],
        };
    }
  }

  const goals: LabGoal[] = [
    { id: "income", title: "First earnings", detail: "Serve a model and assign enough GPU memory to earn income.", done: world.servingIncomeRate > 0, action: open("inference"), label: "Set up serving" },
    { id: "models", title: "Model collection", detail: "Train or license a second model. Compare its stats and choose what to serve.", done: world.userModels.length >= 2, action: open("models"), label: "Find your next model" },
    { id: "expand", title: "Room to grow", detail: "Place another item beside your lab to grow its tiled footprint.", done: world.racks.length + world.placedBuildItems.length >= 2, action: open("store", "infrastructure"), label: "Find your next addition" },
    { id: "decorate", title: "Make it yours", detail: "Place three decorations to give your lab some personality.", done: world.placedBuildItems.length >= 3, action: open("store", "decor"), label: "Choose decorations" },
  ];
  const goal = goals.find((entry) => entry.id === chosenGoal && !entry.done) ?? goals.find((entry) => !entry.done);
  let title = goal?.title ?? "A lab to be proud of";
  let detail = goal?.detail ?? "Your lab is growing. Meet a neighbor, compare models, or redesign your space.";
  let primary: LabGuideAction = goal ?? { label: "Explore the neighborhood", action: open("map") };
  if (world.isTraining && world.trainingGpus === 0) {
    title = "Training needs a GPU";
    detail = "Your training run is paused. Move a GPU to the Training lane to continue.";
    primary = { label: "Assign a GPU", action: open("inference") };
  } else if (world.siteHealth.thermalThrottle < 1 && world.siteHealth.heatLoadKw > world.siteHealth.coolingCapacityKw) {
    title = "Your lab needs cooling";
    detail = "Heat is slowing your GPUs. Add cooling to recover performance.";
    primary = { label: "Choose cooling", action: open("store", "cooling") };
  }
  return { heading: "Your next chapter", title, detail, primary, goals, goal, controls: [{ ...switchGuide, label: "Quick-start guides" }] };
}
