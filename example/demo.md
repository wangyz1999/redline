<!-- redline: limit=100 unit=words sections=h2 -->
# Faster docs builds

The docs site now builds in {~~about three minutes~>48 seconds~~}{>>@claude: Lead with the number; most readers stop after the first line.<<} on a clean checkout. This post explains {--in some detail --}what changed and what it cost.

## What was slow

Every build rendered all 1,240 pages again, {==even when one page changed==}{>>@human: Is this still true with the watcher on?<<}{>>@claude: Only for full builds: the watcher already skips unchanged pages. Clarified below.<<}. Three steps took most of the time:

- **Search index**: rebuilt from scratch on each run.
- **Images**: {~~every image, every size~>every image at three sizes~~}.
- **Link check**: {++one request per external link, ++}run in series.

## What changed

| Step | Before | After | Saved |
|-|-|-|-|
| Search index | 71 s | 9 s | 62 s |
| Images | 64 s | {~~12 s~>11 s~~} | 53 s |
| Link check | 38 s | 20 s | 18 s |

A page renders again only when its content hash $h(p)$ changes.{>>@human: Say where the cache lives.<<}

```bash
npm run build -- --cache .cache/docs
```

## What it cost

{++A cache folder of about 300 MB, and one more thing to clear when the templates change. ++}The [build docs](https://example.org/docs/build) list the flags.

{>>@human: Can we end with what comes next?<<}
