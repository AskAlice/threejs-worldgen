/// <reference types="vite/client" />
declare module 'virtual:viewer-sources' {
  const groups: [string[], () => Promise<Record<string, string>>][]
  export default groups
}
