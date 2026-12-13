import { createRoot } from "react-dom/client";
import "../shared/fonts";
import "../shared/styles.css";
import { installChunkReload, Root } from "../shared/app/Root";
import { useServiceWorkerUpdates } from "../shared/app/serviceWorker";
import { createQueryClient } from "../shared/query";
import { App } from "./App";

installChunkReload();
const client = createQueryClient();

// Installable app: only where the browser allows service workers (https, or localhost). Over plain http on the LAN the
// site still works. A deploy brings a new worker, and the toast offers to reload into the new version.
function WithUpdates() {
  useServiceWorkerUpdates("/sw.js");
  return <App />;
}

createRoot(document.getElementById("root")!).render(
  <Root client={client}>
    <WithUpdates />
  </Root>,
);
