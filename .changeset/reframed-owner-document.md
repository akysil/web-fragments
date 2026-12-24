---
'web-fragments': patch
---

fix(elements): make `ownerDocument` of the nodes a fragment creates the fragment's `document`

`node.ownerDocument` was the fragment's `document` only while the node was in the fragment's DOM. For a node that wasn't inserted yet, or was removed again, and for nodes in a shadow root that the fragment attached to one of its elements, it was the app shell's document. Code that uses `element.ownerDocument.body`, for example to show a dialog, then wrote into the app shell.

```js
// inside a fragment
const div = document.createElement('div');
div.ownerDocument === document; // now true, was false
div.ownerDocument.body === document.body; // now true, was the app shell's body

div.attachShadow({ mode: 'open' }).innerHTML = '<p>hello</p>';
div.shadowRoot.firstChild.ownerDocument === document; // now true, was false

document.body.append(div);
div.remove();
div.ownerDocument === document; // now true, was false
```

This covers the nodes that the fragment's `document` creates (`createElement()`, `createTextNode()`, `createDocumentFragment()`, `createAttribute()` and the like), their descendants, clones made with `cloneNode()`, the nodes that `splitText()` and a range's `createContextualFragment()`, `extractContents()` and `cloneContents()` create, the attributes of the fragment's elements, and any node that is removed from the fragment with `remove()`, `removeChild()`, `replaceChild()`, `replaceWith()` or `replaceChildren()`. A node that moves into another fragment, or that another document takes over, gets that document.

A node that leaves the fragment in another way, for example when its parent is cleared with `innerHTML` or `textContent`, still gets the app shell's document, unless the fragment's `document` created it.
