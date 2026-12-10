// V. One review, four formats: a shot per kind of file (clips/51–54), each drawn the way it
// reads and each with the agent's suggestions in it, so the review is the same everywhere.
// Every shot starts and ends with the cursor at rest in the same place, so the fades join
// still frames.
export default {
  n: 5,
  caption: "V. LaTeX, Markdown, Typst, Word",
  alt: 'Four short scenes, one kind of file each, every one with the agent\'s suggestions struck in red and written in green and its notes in the review panel. LaTeX: a paper drawn as it prints, with numbered sections, a numbered equation and a ruled table; the cursor rests on the citation "Hale and Moss (2019)" and a card opens with its entry from the bibliography, then a click on it shows its source, \\citet{hale2019}, in its place. Markdown: a blog post; under its table the writer types a slash, picks Math block from the menu and types a formula, which draws as an equation when the writer clicks back into the bold words "map lichen", where their asterisks appear. Typst: field notes drawn as a finished page, with the word limit from the file\'s settings comment as a chip, numbered headings, italic and bold, a list and a numbered figure of a map lichen; the writer accepts the agent\'s "predates", and the agent\'s next suggestion, to strike "a steady", lands in the text with its card. Word: a survey report, a .docx reviewed through its text, with a title, headings, a table, and its picture and footnote kept as locked chips; the writer accepts the agent\'s "do" and clicks Apply to Word, and a note confirms one paragraph written into the .docx.',
  shots: [
    { n: 51, label: "LaTeX" },
    { n: 52, label: "Markdown" },
    { n: 53, label: "Typst" },
    { n: 54, label: "Word" },
  ],
  fade: 300,
  transition: "fade",
  gif: { width: 720, file: "readme-formats.gif" },
};
