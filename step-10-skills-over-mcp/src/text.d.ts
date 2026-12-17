// Vite's ?raw import for a skill's Markdown, as html.d.ts does for the screens.
declare module "*.md?raw" {
  const text: string;
  export default text;
}
