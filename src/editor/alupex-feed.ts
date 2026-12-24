import type { Item } from '../data/keepit.js'

/** Desco OTA29398/OTA29399. Select by the valve's pipe-side thread, not
 * by the manifold outlet size. Optional until the actual valve is checked. */
export function alupexFeedPress(quantity: number, valveThread: 'female' | 'male' = 'female'): Item {
  const male = valveThread === 'female'
  return {
    articleNumber: male ? '164122' : '164128',
    productNumber: male ? 'ARL1010300' : 'ARL1110300',
    name: 'Alupex perspuntstuk 26×3 × 4/4″ ' + (male ? 'M' : 'F'),
    quantity, optional: true
  }
}
