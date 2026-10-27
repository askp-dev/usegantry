import { packageScripts, stepText, workflows } from "../../context/workflows";
import { defineRule } from "../helpers";
import { runbookDocs } from "./ops-helpers";

/** Deploys that bypass a platform with instant rollback (Vercel, Netlify, Fly releases, Render…). */
const CUSTOM =
  /\b(?:kubectl\s+(?:apply|set\s+image|replace)|helm\s+(?:upgrade|install)|rsync\s|scp\s|ssh\s+\S+|docker\s+(?:push|compose\s+(?:up|pull)|stack\s+deploy)|appleboy\/ssh-action|easingthemes\/ssh-deploy)\b/;
const ROLLBACK =
  /\b(?:rollout\s+undo|helm\s+rollback|argo(?:proj)?[\s/-]?rollouts|kind:\s*Rollout|flagger|kind:\s*Canary|blue[-_ ]?green|ln\s+-s\w*\s+\S*releases?\/|current\s*->\s*releases|switch(?:es)?\s+traffic|kamal\s+rollback|cap\s+\w+\s+deploy:rollback)/i;
const IMAGE_REF = /\b(?:docker\s+(?:push|tag|build[^\n]*?-t)|image:|tags:)\s*([\w.-]+(?:\.[\w-]+)*(?::\d+)?\/[\w./-]+(?::(?:\$\{\{[^}]*\}\}|[\w.$-])+)?)/g;
const VERSIONED =
  /:(?![lL]atest\b)\S*(?:\$\{\{\s*github\.(?:sha|ref_name|run_number)|\$(?:GITHUB_SHA|CI_COMMIT_SHA|CI_COMMIT_TAG|VERSION|TAG)|\d+\.\d+|[0-9a-f]{7,})/;

export const ops13RollbackPath = defineRule(
  { id: "OPS-13", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Rollback Path for Deploys", scope: "repo" },
  (ctx, emit) => {
    const custom: Array<{ file: string; line: number; text: string }> = [];
    const texts: string[] = [];
    for (const wf of workflows(ctx))
      for (const job of wf.jobs)
        for (const s of job.steps) {
          const t = stepText(s);
          texts.push(t);
          const m = CUSTOM.exec(t);
          if (m) custom.push({ file: wf.file, line: s.line, text: m[0].trim() });
        }
    for (const s of packageScripts(ctx)) {
      texts.push(s.cmd);
      if (/deploy|release/.test(s.name) && CUSTOM.test(s.cmd)) custom.push({ file: s.file, line: s.line, text: s.cmd });
    }
    if (!custom.length) return;
    const all = texts.join("\n");
    const missing: string[] = [];
    const images = [...all.matchAll(IMAGE_REF)].map((m) => m[1]);
    if (images.length && !images.some((i) => VERSIONED.test(i)))
      missing.push(`images are only pushed as \`${images[0].includes(":") ? images[0] : `${images[0]}:latest`}\` (no versioned tag to go back to)`);
    const docs = runbookDocs(ctx)
      .map((f) => ctx.getText(f))
      .join("\n");
    const manifests = ctx.files.all.filter((f) => /\.ya?ml$/.test(f) && /(?:^|\/)(?:k8s|kube|deploy|manifests|charts|helm)\//.test(f));
    if (!ROLLBACK.test(all) && !ROLLBACK.test(docs) && !manifests.some((f) => ROLLBACK.test(ctx.getText(f))))
      missing.push("no `kubectl rollout undo`, `helm rollback`, Argo Rollouts/Flagger or blue-green switch");
    if (!missing.length) return;
    const first = custom[0];
    emit({
      file: first.file,
      line: first.line,
      evidence: `custom deploy (\`${first.text.split("\n")[0]}\`): ${missing.join("; ")}`,
      impact: "When a release breaks production there's no fast way back: someone has to rebuild an older commit and redeploy by hand while the outage runs.",
      agentRemediationPrompt: `In ${first.file}, tag every image with the commit (\`docker build -t <registry>/<app>:\${{ github.sha }} .\` and push that tag, not only \`:latest\`), deploy by that tag (\`kubectl set image deployment/<app> app=<registry>/<app>:\${{ github.sha }}\`), and document the one-command rollback in RUNBOOK.md (\`kubectl rollout undo deployment/<app>\` or \`helm rollback <release>\`); for zero-downtime switches use Argo Rollouts or a blue-green service selector.`,
    });
  },
);
