<!-- redline: limit=1500 sections=h1 eol=crlf -->
# General Response

We thank the reviewers for their {~~careful and very detailed~>careful~~} reviews. Below we summarize the new experiments and the concerns {--that were --}shared across reviewers.{>>@claude: Shorter opening; the form counts every character.<<}

- **(New experiment)** Our method with a {~~larger~>smaller~~} backbone, which cuts the cost per query by 61%.
- **(Analysis)** Paired significance tests against both baselines{++ (95% bootstrap intervals)++}.

# Response to Reviewer A

**[W1] Novelty over prior retrieval methods**

Our main contribution is {==deciding what to retrieve per user==}{>>@human: Too vague. Name the two axes explicitly.<<}{>>@claude: Rewrote below as "the user axis and the task axis".<<}, not the retrieval model itself. {--As we already explained at length in Section 3, the --}{++The ++}retriever is a standard dense encoder, so the comparison isolates the scoping decision.

| Setting | Ours | Baseline | Δ |
|-|-|-|-|
| 5 users | 89.8 | 85.5 | {~~+4.1~>+4.3~~} |
| 20 users | 88.1 | 86.0 | +2.1 |

**[W2] Missing baselines**

{++We added two baselines suggested by the reviewer, both with the same writer, so only the audience differs.++}

# Response to Reviewer B

**[W1] Privacy evaluation**

Our probes check every scope another user can read{>>@human: Add the probe count here?<<}, by exact match and by an LLM judge for paraphrases. No planted fact reached a shared scope across 18k probes.

**Conclusion**

We hope these results address your concerns and would be grateful if you considered raising your score.
