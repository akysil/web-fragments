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
```

This covers the nodes that the fragment's `document` creates (`createElement()`, `createTextNode()`, `createDocumentFragment()` and the like), their descendants and clones made with `cloneNode()`. A node that moves into another fragment, or into the app shell, gets that document while it's there.
