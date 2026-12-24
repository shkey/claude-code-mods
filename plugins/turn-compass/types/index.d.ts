export type Card = { recap: string; choices: string[] }
export type Display = { card: Card; offset: number; demo: boolean; expanded: boolean } | { notice: string; manual?: boolean }

declare module 'claude-code' {
  interface PluginState {
    'turn-compass': { display: Display | null }
  }
}
