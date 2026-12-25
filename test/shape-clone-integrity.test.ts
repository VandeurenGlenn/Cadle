import assert from 'node:assert/strict'
import test from 'node:test'
import { cloneShape, sanitizeShapes, scaleShape } from '../src/editor/model/model.ts'
import { shapeMarkup } from '../src/editor/export/svg-export.ts'
import type { TextShape, SymbolShape } from '../src/editor/model/types.ts'

test('custom text typography survives document load, clone and scale', () => {
  const text: TextShape = { id:'label', kind:'text', position:{x:1,y:2}, text:'Plan', scale:1, fontFamily:'"Open Sans", Arial', fontWeight:700, letterSpacing:1.5 }
  for (const result of [sanitizeShapes([text])[0],cloneShape(text),scaleShape(text,2,2)] as TextShape[]) {
    assert.equal(result.fontFamily,text.fontFamily)
    assert.equal(result.letterSpacing,text.letterSpacing)
    assert.equal(result.fontWeight,text.fontWeight)
  }
  const html=shapeMarkup(text,false)
  assert.match(html,/font-family: &quot;Open Sans&quot;, Arial;/)
  assert.match(html,/letter-spacing: 1.5px;/)
})

test('symbol connection axis and editable catalog members survive cloning and scale without sharing nested state', () => {
  const symbol: SymbolShape = {id:'custom',kind:'symbol',name:'Custom',path:'symbols/test.svg',position:{x:10,y:15},scale:1,oneWireConnectionAxis:'crosswise',
    catalogShapes:[{id:'inner',kind:'text',text:'Inner',position:{x:5,y:5},fontFamily:'Arial',letterSpacing:0.5}]}
  for (const result of [cloneShape(symbol),scaleShape(symbol,2,2)] as SymbolShape[]) {
    assert.equal(result.oneWireConnectionAxis,'crosswise')
    assert.equal(result.catalogShapes?.length,1)
    const text=result.catalogShapes![0] as TextShape
    assert.equal(text.fontFamily,'Arial')
    text.position.x=123
    assert.equal((symbol.catalogShapes![0] as TextShape).position.x,5)
  }
})

test('invalid typography is rejected and imported IDs cannot inject SVG attributes', () => {
  const text: TextShape = {id:'label" onload="unexpected',kind:'text',position:{x:1,y:2},text:'<safe>',scale:1,fontFamily:'Arial; color:red',letterSpacing:Infinity}
  const restored=sanitizeShapes([text])[0] as TextShape
  assert.equal(restored.fontFamily,undefined)
  assert.equal(restored.letterSpacing,undefined)
  const markup=shapeMarkup(text,false)
  assert.ok(!markup.includes('" onload="'))
  assert.ok(!markup.includes('font-family: Arial; color:red'))
  assert.ok(!markup.includes('Infinity'))
  assert.match(markup,/&lt;safe&gt;/)
})
