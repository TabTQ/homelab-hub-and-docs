import { createRoot } from "react-dom/client";
import "../shared/fonts";
import "../shared/styles.css";
import "../shared/docs/docs.css";
import "./docs-app.css";
import { installChunkReload, Root } from "../shared/app/Root";
import { createQueryClient } from "../shared/query";
import { App } from "./App";

installChunkReload();
const client = createQueryClient();

createRoot(document.getElementById("root")!).render(
  <Root client={client}>
    <App />
  </Root>,
);
