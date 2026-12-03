/** @jsxImportSource @jgengine/core/ui/jsx */
import { createRoot } from "@jgengine/core/ui/jsx/client.view";
import { HarborApp } from "./pizza/HarborApp";

const root = document.getElementById("root");
if (root === null) throw new Error("missing #root");
createRoot(root).render(<HarborApp />);
