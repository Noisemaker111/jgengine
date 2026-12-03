import { githubContributions, githubProxy } from "./api/github";
import { siteWorker } from "./siteWorker";

export default siteWorker(githubProxy, githubContributions);
