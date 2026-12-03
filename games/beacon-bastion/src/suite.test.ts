import { join } from "node:path";

import { suiteTest } from "../../shared/suiteTest";
import { content } from "../proofs/content";

// The genre suite's score, run in the game's own tests: a lost proof fails.
suiteTest(join(import.meta.dir, ".."), content);
