// The skills this server provides, through the Skills over MCP extension.
//
//   monthly-sales-review  the same file for every company (skills/)
//   company-playbook      built on each request for the caller's company
//
// The SDK's extension answers skills/list and skills/get, serves the files
// through resources/read, checks each entry and declares the capability. What is
// left to us is below: which skills this caller may see, and how long and with
// whom an answer may be cached.
import { SkillsExtension, skillEntry, type SkillSource } from "@modelcontextprotocol/server/ext/skills";
import type { McpServer } from "@modelcontextprotocol/server";
import monthlySalesReview from "../skills/monthly-sales-review/SKILL.md?raw";
import { getPlaybook, renderPlaybook } from "./playbook";
import type { TenantContext } from "./tenant";

export const SHARED_SKILL_URI = "skill://monthly-sales-review/SKILL.md";
export const PLAYBOOK_URI = "skill://company-playbook/SKILL.md";

// Attaches the skills to ONE request's server. The company is the tenant from
// the verified token. A skill's address holds no company ID, so there is nothing
// in it to change: another company's playbook has no address to ask for.
export function registerSkills(server: McpServer, tenant: TenantContext): void {
  const playbookText = async () => {
    try {
      return renderPlaybook(await getPlaybook(tenant));
    } catch (error) {
      // The cause goes to the log; the client gets a message it can show.
      console.error("Playbook error:", (error as Error).message);
      throw new Error("The company playbook could not be read just now. Try again in a moment.");
    }
  };
  const shared = () => skillEntry("monthly-sales-review", { "SKILL.md": monthlySalesReview });
  const playbook = async () => skillEntry("company-playbook", { "SKILL.md": await playbookText() });

  const source: SkillSource = {
    list: async () => ({ skills: await Promise.all([playbook(), shared()]) }),
    get: async (uri) => (uri === SHARED_SKILL_URI ? shared() : uri === PLAYBOOK_URI ? playbook() : undefined),
    read: async (uri) => {
      if (uri === SHARED_SKILL_URI) return { text: monthlySalesReview, mimeType: "text/markdown" };
      if (uri === PLAYBOOK_URI) return { text: await playbookText(), mimeType: "text/markdown" };
      return undefined;
    },
  };

  // private: the answer depends on who asks, so no shared cache may keep it.
  // 0: ask again each time, so an admin's change is seen at once. strict: a
  // skill that breaks the rules is an error, not silently missing.
  new SkillsExtension({ source, strict: true, cacheHint: { ttlMs: 0, cacheScope: "private" } }).attach(server);
}
