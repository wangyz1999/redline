// Word cloud: the words this text leans on, sized by how often they come back.
const STOP = new Set("the a an and of to in on at by for from with as is are was were be been being has have had it its this that these those i me my we our you your he she they them their which who what when where how than then so but or if do does did am can could would should will just also into out about".split(" "));

export function activate(redline) {
  redline.panels.register({
    id: "cloud",
    title: "Word cloud",
    render(el) {
      const draw = () => {
        const counts = new Map();
        for (const w of redline.doc.clean().toLowerCase().match(/[a-z]+(?:-[a-z]+)*/g) ?? [])
          if (w.length > 2 && !STOP.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
        const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 30);
        const max = top[0]?.[1] ?? 1;
        // big and small words mixed, the same way every time
        const order = top.map(([w, n], i) => ({ w, n, k: (i * 7919) % 31 }));
        order.sort((a, b) => a.k - b.k);
        el.replaceChildren();
        const cloud = document.createElement("div");
        cloud.className = "word-cloud";
        for (const { w, n } of order) {
          const s = document.createElement("span");
          const u = max > 1 ? (n - 1) / (max - 1) : 0;
          s.textContent = w;
          s.style.fontSize = `${14 + 30 * u}px`;
          s.style.fontWeight = String(Math.round(400 + 400 * u));
          if (n === max) s.className = "is-top";
          else if (n > 1) s.className = "is-more";
          s.title = `${w}: ${n}`;
          cloud.append(s);
        }
        el.append(cloud);
      };
      draw();
      return redline.on("change", draw);
    },
  });
}
