// Vite's ?raw import: the file's text, put into the Worker when it is built.
declare module "*.html?raw" {
  const text: string;
  export default text;
}
