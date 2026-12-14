/**
 * Protege a React de nodos DOM que alguien ajeno movió o envolvió (traductor del
 * navegador, extensiones, autocompletado…). Sin esto, React lanza
 * «removeChild/insertBefore: el nodo no es hijo de este nodo» y la pantalla se cae.
 * Es el parche habitual descrito en facebook/react#11538: si el nodo ya no cuelga
 * de ese padre, no hay nada que quitar/insertar y se sigue sin romper.
 */
export function isDomMutationError(error) {
  const msg = String(error?.message || error || '')
  return /removeChild|insertBefore|not a child of this node|no es un hijo de este nodo/i.test(msg)
}

let installed = false

export function installDomMutationGuard(NodeCtor = typeof Node !== 'undefined' ? Node : null) {
  if (installed || !NodeCtor) return false
  installed = true

  const proto = NodeCtor.prototype
  const originalRemoveChild = proto.removeChild
  const originalInsertBefore = proto.insertBefore

  proto.removeChild = function guardedRemoveChild(child) {
    if (child && child.parentNode !== this) {
      console.warn('[DOM] removeChild ignorado: el nodo ya no era hijo de este padre.', child)
      return child
    }
    return originalRemoveChild.apply(this, arguments)
  }

  proto.insertBefore = function guardedInsertBefore(newNode, referenceNode) {
    if (referenceNode && referenceNode.parentNode !== this) {
      console.warn('[DOM] insertBefore ignorado: el nodo de referencia ya no era hijo de este padre.', referenceNode)
      return newNode
    }
    return originalInsertBefore.apply(this, arguments)
  }

  return true
}
