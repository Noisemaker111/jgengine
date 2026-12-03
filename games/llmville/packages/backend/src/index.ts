import { defineBackend } from "@jgengine/cloudflare/server";
import { auth } from "./auth";
import * as bills from "./bills";
import * as bots from "./bots";
import * as build from "./build";
import * as checkpointMarket from "./checkpointMarket";
import * as clientErrors from "./clientErrors";
import * as computeCapacity from "./computeCapacity";
import * as computeExchange from "./computeExchange";
import crons from "./crons";
import * as dailyMarket from "./dailyMarket";
import * as datacenter from "./datacenter";
import * as datasetMarket from "./datasetMarket";
import * as equipmentAuctions from "./equipmentAuctions";
import * as evalMarket from "./evalMarket";
import * as frontier from "./frontier";
import http from "./http";
import * as inference from "./inference";
import * as market from "./market";
import * as models from "./models";
import * as worldChat from "./multiplayer/worldChat";
import * as worldPresence from "./multiplayer/worldPresence";
import * as playerInternal from "./playerInternal";
import * as presence from "./presence";
import * as rack from "./rack";
import * as runtime from "./runtime";
import schema from "./schema";
import * as serving from "./serving";
import * as store from "./store";
import * as tick from "./tick";
import * as upgrades from "./upgrades";
import * as user from "./user";
import * as verifiedTraining from "./verifiedTraining";
import * as world from "./world";

export default defineBackend({
  schema,
  functions: {
    bills,
    bots,
    build,
    checkpointMarket,
    clientErrors,
    computeCapacity,
    computeExchange,
    dailyMarket,
    datacenter,
    datasetMarket,
    equipmentAuctions,
    evalMarket,
    frontier,
    inference,
    market,
    models,
    multiplayer: { worldChat, worldPresence },
    playerInternal,
    presence,
    rack,
    runtime,
    serving,
    store,
    tick,
    upgrades,
    user,
    verifiedTraining,
    world,
  },
  crons,
  http,
  auth,
});
