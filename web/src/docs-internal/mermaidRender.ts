// Mermaid → SVG in the editor (D13). Mermaid (~1 MB) is its own chunk, loaded the first time a diagram is shown, and never
// part of the public bundle: on save the editor stores a light and a dark SVG, and pages show those as <img>.

// Colours follow the Fjord tokens in shared/fjord.css. The SVGs are stored, so they cannot read CSS variables.
const THEME_VARS = {
  dark: {
    background: "#111b1f",
    primaryColor: "#172429",
    primaryTextColor: "#e7efed",
    primaryBorderColor: "#4fd1b8",
    secondaryColor: "#111b1f",
    tertiaryColor: "#0b1215",
    lineColor: "#9aaba8",
    textColor: "#e7efed",
    mainBkg: "#172429",
    nodeBorder: "#4fd1b8",
    clusterBkg: "#111b1f",
    clusterBorder: "#223338",
    edgeLabelBackground: "#111b1f",
    noteBkgColor: "#172429",
    noteTextColor: "#e7efed",
    noteBorderColor: "#f08a4b",
  },
  light: {
    background: "#ffffff",
    primaryColor: "#f0f4f3",
    primaryTextColor: "#13201e",
    primaryBorderColor: "#04695d",
    secondaryColor: "#ffffff",
    tertiaryColor: "#f3f5f4",
    lineColor: "#55635f",
    textColor: "#13201e",
    mainBkg: "#f0f4f3",
    nodeBorder: "#04695d",
    clusterBkg: "#ffffff",
    clusterBorder: "#e1e8e6",
    edgeLabelBackground: "#ffffff",
    noteBkgColor: "#f0f4f3",
    noteTextColor: "#13201e",
    noteBorderColor: "#ab4c17",
  },
} as const;

let chain: Promise<unknown> = Promise.resolve();
let seq = 0;

/** Renders one diagram. Calls are queued: mermaid keeps global state, so two renders must not overlap. */
export function renderMermaid(source: string, theme: "light" | "dark"): Promise<string> {
  const run = async () => {
    const mermaid = (await import("mermaid")).default;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: THEME_VARS[theme],
      // Plain SVG text instead of HTML labels, so the picture is the same when shown through <img>.
      flowchart: { htmlLabels: false },
      fontFamily: "Inter, Helvetica Neue, Arial, sans-serif",
    });
    const id = `dx-mermaid-${++seq}`;
    try {
      const { svg } = await mermaid.render(id, source);
      return svg;
    } finally {
      document.getElementById(id)?.remove();
      document.getElementById("d" + id)?.remove();
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

/** Mermaid's error text without its stack and parser noise. */
export function mermaidError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.split("\n").slice(0, 4).join("\n").slice(0, 400);
}
