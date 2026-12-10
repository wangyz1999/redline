// VI. One sentence, another page: six requests in a row, each made by the agent while the page
// follows (clips/61–66). Each shot starts on the page the last one left, so the cuts only clear
// the terminal for the next request.
export default {
  n: 6,
  caption: "VI. Ask for another page",
  alt: "The lichen essay in redline, restyled six times in a row. In a terminal strip below, the writer asks for each look in one line, the agent's edits to its stylesheet and its commands scroll past, and the page changes as they land. \"Make it look typed on a typewriter\": one monospaced face, double spaced, on a sheet of paper, the changes in red. \"Now a newspaper front page\": a masthead, a heavy headline, three justified columns and a drop cap. \"Too bright for bed\": warm amber on dark brown, in a larger Literata, with a note naming the agent's change and an Undo button. \"A green-screen terminal\": glowing green capitals on black, with scan lines. \"Show me the words I lean on, as a cloud\": the agent writes an extension and asks; the writer turns it on, and a Word cloud tab shows lichen, there, not and wall largest. \"Hide everything but the words\": the panel closes, the markup goes, the bars fade, and only the essay is left.",
  shots: [
    { n: 61, label: "Typewriter" },
    { n: 62, label: "Broadsheet" },
    { n: 63, label: "Night" },
    { n: 64, label: "Phosphor" },
    { n: 65, label: "Word cloud" },
    { n: 66, label: "Focus" },
  ],
  fade: 300,
  transition: "fade",
  gif: { width: 720, fps: 10, colors: 96, file: "readme-looks.gif" },
  keyShot: 62,
};
