type Pair = readonly [number, number]

/** Choose mutually compatible lead variants while leaving unrelated circuits
 * in place. A single-circuit sweep can strand two neighbours which both need
 * to move before their common lane clears. */
export const selectHeatingLanePairs = (pairs: readonly Pair[][],
  clash: (circuit: number, a: Pair, other: number, b: Pair) => boolean,
  checkpoint: () => void = () => {}): Pair[] => {
  const chosen = pairs.map((): Pair => [0, 0])
  const conflicts = (circuit: number, option: Pair, omit = -1) =>
    chosen.reduce((count, choice, other) => count +
      Number(other !== circuit && other !== omit && clash(circuit, option, other, choice)), 0)
  for (let pass = 0; pass < 5; pass++) {
    let changed = false
    for (let i = 0; i < pairs.length; i++) {
      const circuit = pass % 2 ? pairs.length - 1 - i : i
      let best = conflicts(circuit, chosen[circuit])
      if (!best) continue
      for (const option of pairs[circuit]) {
        checkpoint()
        const cost = conflicts(circuit, option)
        if (cost < best) { best = cost; chosen[circuit] = option; changed = true }
        if (!best) break
      }
    }
    // Rank each side without its conflicting neighbour. Retain alternatives
    // which respect other routes before testing the two edits together.
    let repairs = 0
    for (let a = 0; a < pairs.length && repairs < 8; a++) for (let b = a + 1; b < pairs.length && repairs < 8; b++) {
      if (!clash(a, chosen[a], b, chosen[b])) continue
      checkpoint()
      const shortlist = (circuit: number, omit: number) => pairs[circuit].map((option) => {
        checkpoint()
        return { option, cost: conflicts(circuit, option, omit) }
      }).sort((x, y) => x.cost - y.cost).slice(0, 12)
      const left = shortlist(a, b), right = shortlist(b, a)
      let best = conflicts(a, chosen[a], b) + conflicts(b, chosen[b], a) + 1
      let replacement: [Pair, Pair] | undefined
      for (const x of left) for (const y of right) {
        checkpoint()
        if (x.cost + y.cost >= best || clash(a, x.option, b, y.option)) continue
        best = x.cost + y.cost
        replacement = [x.option, y.option]
      }
      if (replacement) {
        ;[chosen[a], chosen[b]] = replacement
        changed = true
        repairs++
      }
    }
    if (!changed) break
  }
  // A row of nested bends can require several adjacent pairs to move
  // together. At a local minimum try a bounded search of the actual
  // conflicts, keeping the best known arrangement if it runs out of work.
  const seen = new Set<string>()
  let remaining = 120, best = [...chosen]
  const allConflicts = (choices: readonly Pair[]) => {
    const edges: [number, number][] = []
    for (let a = 0; a < choices.length; a++) for (let b = a + 1; b < choices.length; b++)
      if (clash(a, choices[a], b, choices[b])) edges.push([a, b])
    return edges
  }
  let bestCount = allConflicts(best).length
  const search = (choices: Pair[], depth: number) => {
    if (!bestCount || depth > 5 || remaining-- <= 0) return
    checkpoint()
    const key = choices.map((pair) => pair.join(',')).join(':')
    if (seen.has(key)) return
    seen.add(key)
    const edges = allConflicts(choices)
    if (edges.length < bestCount) { best = choices; bestCount = edges.length }
    if (!edges.length || edges.length > bestCount + 2) return
    const degree = new Map<number, number>()
    for (const [a, b] of edges) {
      degree.set(a, (degree.get(a) ?? 0) + 1)
      degree.set(b, (degree.get(b) ?? 0) + 1)
    }
    const [a, b] = edges.reduce((first, next) => degree.get(first[0])! + degree.get(first[1])! >=
      degree.get(next[0])! + degree.get(next[1])! ? first : next)
    const branches = [a, b].flatMap((circuit) => {
      const current = choices[circuit]
      return pairs[circuit].filter((option) => option[0] !== current[0] || option[1] !== current[1]).map((option) => {
        checkpoint()
        const cost = choices.reduce((count, peer, other) =>
          count + Number(other !== circuit && clash(circuit, option, other, peer)), 0)
        return { circuit, option, cost }
      })
    }).sort((a, b) => a.cost - b.cost).slice(0, 10)
    for (const { circuit, option } of branches) {
      if (!bestCount || remaining <= 0) break
      const next = [...choices]
      next[circuit] = option
      search(next, depth + 1)
    }
  }
  if (bestCount) search(chosen, 0)
  return best
}
