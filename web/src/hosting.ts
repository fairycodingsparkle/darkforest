import type { NewGame } from './api'

export interface Settings {
  agents: number; stars: number; turns: number; scripted: string
  seed: string; invite: boolean; live: boolean; archaeology: boolean
  limit: string; fixed: boolean; upkeep: number
}

export const defaults: Settings = {
  agents: 3, stars: 288, turns: 100, scripted: '', seed: '', invite: false, live: true,
  archaeology: false, limit: '', fixed: false, upkeep: 2,
}

export function rivalsAtTwelve({ stars, agents }: Settings) {
  const total = stars / 12
  if (Number.isInteger(total) && Number.isInteger(agents) && agents > 0 && agents <= total) return String(total - agents)
}

export function checkSettings(s: Settings) {
  if (!Number.isInteger(s.agents) || s.agents < 1 || s.agents > 1000) return 'Choose 1–1,000 agent seats.'
  if (!Number.isInteger(s.turns) || s.turns < 5 || s.turns > 1000) return 'Choose 5–1,000 turns.'
  if (s.scripted !== '' && (!Number.isInteger(+s.scripted) || +s.scripted < 0)) return 'Choose a whole number of scripted rivals.'
  const count = s.agents + Number(s.scripted)
  if (s.scripted !== '' && count < 2) return 'Add at least one opponent or leave scripted rivals on automatic.'
  if (count > 1000 || count * 6 > s.stars) return 'This galaxy has room for ' + Math.min(1000, Math.floor(s.stars / 6)) + ' civilizations. Pick more stars or fewer seats.'
  if (new TextEncoder().encode(s.seed.trim()).length > 100) return 'Use a seed of at most 100 bytes.'
}

export function settings(name: string, s: Settings): NewGame {
  return {
    name: name.trim(), agents: s.agents, stars: s.stars, live_spectators: s.live, private: s.invite,
    ...(s.scripted === '' ? {} : { scripted: Number(s.scripted) }),
    ...(s.seed.trim() ? { seed: s.seed.trim() } : {}),
    ...(s.limit ? { turn_seconds: Number(s.limit), pace: s.fixed ? 'fixed' : 'ready' } : {}),
    rules: {turns:s.turns, archaeology:s.archaeology, ...(s.upkeep !== 2 ? {distance_upkeep:s.upkeep} : {})},
  }
}
