export const ABOUT_LEDE =
  "LLMville is a cozy co-op game you play in the browser. Start on the open floor of a shared datacenter, place your first rack, and choose whether to train a model or earn by serving one.";

export const ABOUT_SECTIONS = [
  {
    title: "Your lab, your pace",
    body: "Walk your space in 3D, place racks and cooling, and tune how compute splits between training and serving. There is no rush — expand when your models and income are ready.",
  },
  {
    title: "Train models, serve tokens",
    body: "Collect data and fine-tune a model of your own, or serve an unlocked base model without training. Serving earns in-game money on the GPUs you assign to it.",
  },
  {
    title: "One job per GPU",
    body: "Assign each GPU to data collection, training, or serving. Start with one card and move it between jobs, or grow your lab to run jobs in parallel.",
  },
  {
    title: "Co-op by design",
    body: "Explore the datacenter with friends and agents, and grow your lab where you started. Sign in to keep your progress across sessions.",
  },
] as const;

export const ABOUT_PLAY_STEPS = [
  "Sign in or create an account",
  "Place a rack and choose the Train or Serve quick-start guide",
] as const;
