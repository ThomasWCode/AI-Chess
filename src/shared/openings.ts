// A set of well-known openings to start games from. Without one, a model tends to play the
// same first moves every game, and twenty games tell little more than one.
// Each is a short line of standard moves; a test plays every one through the rules.

export interface Opening {
  name: string
  moves: string[]
}

const line = (name: string, moves: string): Opening => ({ name, moves: moves.split(' ') })

export const OPENINGS: Opening[] = [
  line('Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6'),
  line('Italian Game', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6'),
  line('Scotch Game', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6'),
  line('Petrov Defence', 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4'),
  line('Vienna Game', 'e4 e5 Nc3 Nf6 f4 d5'),
  line("King's Gambit", 'e4 e5 f4 exf4 Nf3 g5'),
  line('Sicilian Najdorf', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'),
  line('Sicilian Dragon', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6'),
  line('Sicilian Alapin', 'e4 c5 c3 Nf6 e5 Nd5'),
  line('French Defence', 'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7'),
  line('Caro-Kann Defence', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5'),
  line('Scandinavian Defence', 'e4 d5 exd5 Qxd5 Nc3 Qa5'),
  line('Pirc Defence', 'e4 d6 d4 Nf6 Nc3 g6'),
  line("Alekhine's Defence", 'e4 Nf6 e5 Nd5 d4 d6'),
  line("Queen's Gambit Declined", 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7'),
  line("Queen's Gambit Accepted", 'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6'),
  line('Slav Defence', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4'),
  line("King's Indian Defence", 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6'),
  line('Nimzo-Indian Defence', 'd4 Nf6 c4 e6 Nc3 Bb4'),
  line("Queen's Indian Defence", 'd4 Nf6 c4 e6 Nf3 b6'),
  line('Grünfeld Defence', 'd4 Nf6 c4 g6 Nc3 d5'),
  line('Dutch Defence', 'd4 f5 g3 Nf6 Bg2 e6'),
  line('London System', 'd4 d5 Bf4 Nf6 e3 e6 Nf3 c5'),
  line('Catalan Opening', 'd4 Nf6 c4 e6 g3 d5 Bg2 Be7'),
  line('English Opening', 'c4 e5 Nc3 Nf6 Nf3 Nc6'),
  line('Réti Opening', 'Nf3 d5 c4 e6 g3 Nf6')
]

export function findOpening(name: string | undefined): Opening | undefined {
  return name ? OPENINGS.find((opening) => opening.name === name) : undefined
}
