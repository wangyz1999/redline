// IV. Made for what you write: three kinds of writing, each with the one thing it needs, and
// the chip in the top bar naming what the page detected (Paper, Form, Blog post). Every shot
// starts and ends with the cursor at rest in the same place, so the fades join still frames.
export default {
  n: 4,
  caption: "IV. Paper, application, blog post",
  alt: 'Three short scenes, each a different kind of writing, and the chip in the top bar names what the page detected: Paper, Form, Blog post. Paper: a LaTeX paper drawn as it prints. The agent suggests adding "and a well-studied one" with a citation whose key is not in the bibliography; the page draws it as "?orme2019", and the flag on its card, hovered, names the closest key, orme2021. The writer rejects it. Application: a grant form allowing 600 characters a question. One answer stands at 680, red in the outline; the agent\'s three cuts arrive, struck in red and written in green, and it falls to 567, back within the limit. The writer opens the Budget tab and copies the answer\'s clean text for the web form. Blog post: a post whose front matter shows as a card above a drawing of a field wall. From the file menu the writer opens Export and copies the post as rich text, the picture inside it, ready to paste into Medium.',
  shots: [
    { n: 41, label: "Paper" },
    { n: 42, label: "Application" },
    { n: 43, label: "Blog post" },
  ],
  fade: 300,
  transition: "fade",
  // 12 fps and 96 colors keep it under 1.5 MB (the fades cost whole frames)
  gif: { width: 720, fps: 12, colors: 96, file: "readme-uses.gif" },
};
