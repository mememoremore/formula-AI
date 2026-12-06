const { mathjax } = require('@mathjax/src/js/mathjax.js')
const { TeX } = require('@mathjax/src/js/input/tex.js')
const { liteAdaptor } = require('@mathjax/src/js/adaptors/liteAdaptor.js')
const { RegisterHTMLHandler } = require('@mathjax/src/js/handlers/html.js')
const { STATE } = require('@mathjax/src/js/core/MathItem.js')
require('@mathjax/src/js/input/tex/base/BaseConfiguration.js')
require('@mathjax/src/js/input/tex/ams/AmsConfiguration.js')
require('@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js')
require('@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js')
require('@mathjax/src/js/input/tex/mathtools/MathtoolsConfiguration.js')
RegisterHTMLHandler(liteAdaptor())
const doc = mathjax.document('', {
  InputJax: new TeX({
    packages: ['base', 'ams', 'boldsymbol', 'newcommand', 'mathtools'],
    maxMacros: 1000,
    maxBuffer: 10000,
  }),
})
exports.inspectFormula = (latex, inspect) => {
  if (
    typeof latex !== 'string' ||
    latex.length > 5000 ||
    /\\(?:href|url|includegraphics|require|html\w*)\b/i.test(latex)
  )
    throw Error('Invalid formula')
  try {
    const root = doc.convert(latex, { display: true, end: STATE.COMPILED })
    root.walkTree((n) => {
      if (n.kind === 'merror') throw Error('Invalid formula')
    })
    return inspect(root)
  } finally {
    doc.clear()
    doc.inputJax[0].reset()
  }
}
