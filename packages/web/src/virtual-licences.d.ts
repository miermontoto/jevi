// el módulo que genera el plugin jevi-licences de vite.config.ts para /licences
declare module 'virtual:licences' {
  export const packages: { name: string; versions: string[]; license: string }[];
  export const datasets: { id: string; name: string; publisher: string; homepage: string; licenceUrl: string; citation: string }[];
}
