// How to load the skill into AI tools. Used by the Developer Skill page and by IMPORT.md in the download.
// Vendor menus change: each entry links to the vendor's own page. Checked on the date below.
export const IMPORT_CHECKED = '17 December 2026';

export const IMPORT = [
  { name: 'Claude', steps: [
    '<b>Claude app:</b> click <b>Plugins</b> in the sidebar, then <b>Add</b>, then <b>Upload plugin</b>, and choose the ZIP. If you still see <b>Customize</b>, use <b>Customize &gt; Skills</b>, then <b>+</b>, <b>Create skill</b>, <b>Upload a skill</b>. Code execution must be turned on.',
    '<b>Claude Code:</b> unzip and put the folder in <code>.claude/skills/</code> in your project.'
  ], source: ['Claude Help Center', 'https://support.claude.com/en/articles/12512180-use-skills-in-claude'] },
  { name: 'ChatGPT and Codex', steps: [
    '<b>ChatGPT</b> (Business, Enterprise, Healthcare and Edu, if your workspace allows it): open <b>Plugins</b> in the sidebar, then the <b>Skills</b> tab, then <b>Add</b>, <b>Upload from your computer</b>.',
    '<b>Other ChatGPT plans:</b> use the chat method below.',
    '<b>Codex:</b> unzip and put the folder in <code>.agents/skills/</code> in your project.'
  ], source: ['OpenAI Help Center', 'https://help.openai.com/en/articles/20001066-skills-in-chatgpt'] },
  { name: 'Gemini', steps: [
    '<b>Gemini app:</b> unzip first. Open the <b>Skills</b> page, then <b>Create</b>, <b>Upload</b>, and choose the <code>ion-developer</code> folder.',
    '<b>Gemini CLI:</b> put the folder in <code>.gemini/skills/</code> or <code>.agents/skills/</code> in your project.'
  ], source: ['Gemini Apps Help', 'https://support.google.com/gemini/answer/18977944'] },
  { name: 'Grok', steps: [
    '<b>Grok web and mobile:</b> open <a href="https://grok.com/skills">grok.com/skills</a> and create a skill by uploading a file. If it will not take the ZIP, use the chat method below.',
    '<b>Grok Build:</b> put the folder in <code>.grok/skills/</code> in your project. It also reads Claude Code skills.'
  ], source: ['Grok documentation', 'https://docs.grok.com/build/features/skills-plugins-marketplaces'] },
  { name: 'DeepSeek', steps: [
    '<b>DeepSeek Harness</b> (the coding agent): put the folder in <code>.dsh/skills/</code> or <code>.agents/skills/</code> in your project.',
    '<b>DeepSeek chat:</b> we found no skill upload. Use the chat method below.'
  ], source: ['deepseek-harness on GitHub', 'https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/skills.md'] }
];

// Works in any chat tool that accepts file attachments.
export const IMPORT_CHAT = 'Unzip, attach <code>SKILL.md</code> and the files you need from <code>guides/</code>, then write: <i>Follow SKILL.md. I am building an ION buyer app (or seller app).</i> This lasts for that conversation only.';
