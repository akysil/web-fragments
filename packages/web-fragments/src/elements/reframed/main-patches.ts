import { type NestedIframes, ReframedShadowRoot, reframedMetadataSymbol } from './reframed';
import { reframedDomInsertion, reframedMultiNodeDomInsertion } from './script-execution';

export function initializeMainContext(patchHistory: boolean) {
	if (!(reframedInitializedSymbol in window)) {
		Object.assign(window, { [reframedInitializedSymbol]: true });
		monkeyPatchDOMInsertionMethods();
		monkeyPatchDOMRemovalMethods();
		monkeyPatchMiscNodeMethods();
		monkeyPatchEventListenerMethods();
	}

	if (patchHistory && !(reframedInitializedHistoryPatchSymbol in window)) {
		Object.assign(window, { [reframedInitializedHistoryPatchSymbol]: true });
		monkeyPatchHistoryAPI();
	}
}

/**
 * Node, Element, CharacterData, Text and Range members that reframed patches on the main window's prototypes.
 */
const patchedNodeMembers = [
	'appendChild',
	'insertBefore',
	'replaceChild',
	'removeChild',
	'getRootNode',
	'ownerDocument',
	'cloneNode',
] as const;
const patchedElementMembers = [
	'insertAdjacentElement',
	'append',
	'prepend',
	'replaceChildren',
	'replaceWith',
	'before',
	'after',
	'remove',
] as const;
const patchedCharacterDataMembers = ['replaceWith', 'before', 'after', 'remove'] as const;
const patchedTextMembers = ['splitText'] as const;
const patchedRangeMembers = ['createContextualFragment', 'extractContents', 'cloneContents'] as const;

/**
 * Installs the main window's Node, Element, CharacterData, Text and Range patches on the prototypes of a fragment's
 * iframe window too.
 *
 * Every node of a fragment lives in the main document, but its JS object isn't always created by the main window.
 * Chromium creates a node's JS object in the realm of the code that reaches the node first, for example in the iframe's
 * realm when the fragment's MutationObserver or IntersectionObserver callback reads a node that no script touched
 * before, or when an unused JS object was garbage collected and a new one is created later. Such an object inherits
 * from the iframe's Node.prototype, so without these patches its ownerDocument would be the main document, its
 * getRootNode() the shadow root, and inserting scripts through it would skip reframed's script execution.
 *
 * The patched members are generic: for nodes outside of a fragment (such as the iframe's own document) they behave
 * like the unpatched ones.
 */
export function initializeMainContextPatchesInFrame(iframeWindow: Window & typeof globalThis) {
	for (const member of patchedNodeMembers) {
		Object.defineProperty(
			iframeWindow.Node.prototype,
			member,
			Object.getOwnPropertyDescriptor(Node.prototype, member)!,
		);
	}
	for (const member of patchedElementMembers) {
		Object.defineProperty(
			iframeWindow.Element.prototype,
			member,
			Object.getOwnPropertyDescriptor(Element.prototype, member)!,
		);
	}
	for (const member of patchedCharacterDataMembers) {
		Object.defineProperty(
			iframeWindow.CharacterData.prototype,
			member,
			Object.getOwnPropertyDescriptor(CharacterData.prototype, member)!,
		);
	}
	for (const member of patchedTextMembers) {
		Object.defineProperty(
			iframeWindow.Text.prototype,
			member,
			Object.getOwnPropertyDescriptor(Text.prototype, member)!,
		);
	}
	for (const member of patchedRangeMembers) {
		Object.defineProperty(
			iframeWindow.Range.prototype,
			member,
			Object.getOwnPropertyDescriptor(Range.prototype, member)!,
		);
	}
}

const reframedInitializedSymbol = Symbol('reframed:initialized');
const reframedInitializedHistoryPatchSymbol = Symbol('reframed:initializedHistoryPatch');

export const unpatchedNodeProto = {
	appendChild: Node.prototype.appendChild,
	insertBefore: Node.prototype.insertBefore,
	replaceChild: Node.prototype.replaceChild,
	getRootNode: Node.prototype.getRootNode,
};

const unpatchedOwnerDocument = Object.getOwnPropertyDescriptor(Node.prototype, 'ownerDocument')!.get!;

const unpatchedElementProto = {
	insertAdjacentElement: Element.prototype.insertAdjacentElement,
};

/**
 * Returns the iframe document associated with a fragment if the `node` passed is part of the fragment.
 *
 * Because the fragment's shadowroot is a boundary between the virtualized and non-virtualized DOM, it is being interacted with by both the code running in the iframe and the code running in the main frame. This is why we need to be able to treat it correctly in both contexts.
 *
 * Good example of shadowroot being considered to be part of the fragment is when we are appending a new child to the shadowroot, and we need to get hold of the iframe document so that we execute any scripts being appended in the iframe.
 *
 * On the other hand if a code executing in the main frame is checking `ownerDocument` of the shadowroot, we don't want to expose the iframe document, see `getFragmentDocument`.
 *
 * @param node
 * @returns
 */
function getIframeDocumentIfWithinReframedDom(node: Node) {
	const root = unpatchedNodeProto.getRootNode.call(node) as ReframedShadowRoot;
	return root?.[reframedMetadataSymbol]?.iframe.contentDocument ?? undefined;
}

/**
 * The iframe document of the fragment that a node belongs to while the node is outside of the fragment's DOM, where
 * nothing else connects the two: the fragment that created the node, or the one that the node was removed from. A
 * range that a fragment created is remembered the same way, for the nodes that the range creates.
 */
const fragmentDocuments = new WeakMap<Node | Range, Document>();

/**
 * Remembers that the `target` belongs to the fragment with this iframe document, or with `undefined`, to none.
 */
export function setFragmentDocument<T extends Node | Range>(target: T, iframeDocument: Document | undefined): T {
	if (iframeDocument) {
		fragmentDocuments.set(target, iframeDocument);
	} else {
		fragmentDocuments.delete(target);
	}
	return target;
}

/**
 * Returns the iframe document of the fragment that owns the `node`: the fragment whose DOM the node is in, or else the
 * one that the detached tree the node is in belongs to. Returns undefined for the nodes of the main document, which
 * include the fragment's shadow root, and for the nodes of other documents.
 */
function getFragmentDocument(node: Node): Document | undefined {
	let root = unpatchedNodeProto.getRootNode.call(node) as ReframedShadowRoot;
	if (root === node && root[reframedMetadataSymbol]) {
		return undefined;
	}
	while (!root[reframedMetadataSymbol]) {
		const nodeType = root.nodeType;
		if (nodeType === Node.DOCUMENT_NODE) {
			return undefined;
		}
		// A shadow root that the fragment attached to one of its elements isn't the fragment's root, and an attribute is its
		// own root, so go on from the element that has it.
		const element =
			nodeType === Node.DOCUMENT_FRAGMENT_NODE
				? root.host
				: nodeType === Node.ATTRIBUTE_NODE
					? (root as Node as Attr).ownerElement
					: undefined;
		if (!element) {
			// a detached tree that another document adopted isn't the fragment's any more
			return unpatchedOwnerDocument.call(root) === document ? fragmentDocuments.get(root) : undefined;
		}
		root = unpatchedNodeProto.getRootNode.call(element) as ReframedShadowRoot;
	}
	return root[reframedMetadataSymbol].iframe.contentDocument ?? undefined;
}

/**
 * Returns the named-iframe handling of the fragment that `node` is part of, if the fragment opted in to it.
 */
function getNestedIframes(node: Node): NestedIframes | undefined {
	return (unpatchedNodeProto.getRootNode.call(node) as ReframedShadowRoot)?.[reframedMetadataSymbol]?.nestedIframes;
}

function monkeyPatchDOMInsertionMethods() {
	Node.prototype.appendChild = function appendChild<T extends Node>(this: Node, childNode: T): T {
		const args = [...arguments] as [T, ...any[]];
		const doInsertTheNode = (replacement?: Node) =>
			unpatchedNodeProto.appendChild.apply(this, (replacement ? [replacement, ...args.slice(1)] : args) as any) as T;
		const iframeDocument = getIframeDocumentIfWithinReframedDom(this);
		return reframedDomInsertion(
			childNode,
			doInsertTheNode,
			iframeDocument,
			this,
			iframeDocument && getNestedIframes(this),
		);
	};

	Node.prototype.insertBefore = function insertBefore<T extends Node>(this: Node, childNode: T): T {
		const args = [...arguments] as [T, ...any[]];
		const doInsertTheNode = (replacement?: Node) =>
			unpatchedNodeProto.insertBefore.apply(this, (replacement ? [replacement, ...args.slice(1)] : args) as any) as T;
		const iframeDocument = getIframeDocumentIfWithinReframedDom(this);
		return reframedDomInsertion(
			childNode,
			doInsertTheNode,
			iframeDocument,
			this,
			iframeDocument && getNestedIframes(this),
		);
	};

	Node.prototype.replaceChild = function replaceChild<T extends Node>(this: Node, childNode: Node, oldChildNode: T): T {
		const doInsertTheNode = (replacement?: Node) =>
			unpatchedNodeProto.replaceChild.call(this, replacement ?? childNode, oldChildNode) as T;
		const iframeDocument = getIframeDocumentIfWithinReframedDom(this);
		reframedDomInsertion(childNode, doInsertTheNode, iframeDocument, this, iframeDocument && getNestedIframes(this));
		return oldChildNode;
	};

	Element.prototype.insertAdjacentElement = function after<T extends Element>(
		this: Element,
		where: InsertPosition,
		element: T,
	): T | null {
		const doInsertTheNode = (replacement?: Node) =>
			unpatchedElementProto.insertAdjacentElement.call(this, where, (replacement as T) ?? element) as T;
		const iframeDocument = getIframeDocumentIfWithinReframedDom(this);
		return reframedDomInsertion(
			element,
			doInsertTheNode,
			iframeDocument,
			undefined,
			iframeDocument && getNestedIframes(this),
		);
	} satisfies typeof Element.prototype.insertAdjacentElement;

	// These methods insert any number of nodes in one call. before(), after() and replaceWith() insert into this node's
	// parent, which is in the same tree: the fragment's shadow root or one of its descendants.
	const insertsIntoParent: readonly string[] = ['replaceWith', 'before', 'after'];
	// Text and comment nodes have those three too, and frameworks such as Lit, Svelte and Solid insert next to comment anchors.
	(
		[
			[Element.prototype, ['append', 'prepend', 'replaceChildren', 'replaceWith', 'before', 'after']],
			[CharacterData.prototype, ['replaceWith', 'before', 'after']],
		] as const
	).forEach(([proto, methods]) => {
		methods.forEach((method) => {
			const unpatchedMethod = proto[method as keyof typeof proto] as (...nodes: (Node | string)[]) => void;
			Object.defineProperty(proto, method, {
				...Object.getOwnPropertyDescriptor(proto, method),
				value: function patchedMultiNodeInsertion(this: Node, ...nodes: (Node | string)[]) {
					const iframeDocument = getIframeDocumentIfWithinReframedDom(this);
					reframedMultiNodeDomInsertion(
						nodes,
						(nodesToInsert) => unpatchedMethod.apply(this, nodesToInsert),
						iframeDocument,
						insertsIntoParent.includes(method) ? this.parentNode : this,
						iframeDocument && getNestedIframes(this),
					);
				},
			});
		});
	});
}

/**
 * A node that is removed from its parent keeps the document it had there: the fragment's, if the parent was in a
 * fragment's DOM or in a detached tree of a fragment, and its own one otherwise.
 */
function monkeyPatchDOMRemovalMethods() {
	const removedChild = (_parent: Node, child: Node) => [child];
	const removedSelf = (node: Node) => [node];
	(
		[
			[Node.prototype, 'removeChild', removedChild],
			[Node.prototype, 'replaceChild', (_parent: Node, _newChild: Node, oldChild: Node) => [oldChild]],
			[Element.prototype, 'remove', removedSelf],
			[Element.prototype, 'replaceWith', removedSelf],
			[Element.prototype, 'replaceChildren', (parent: Node) => [...parent.childNodes]],
			[CharacterData.prototype, 'remove', removedSelf],
			[CharacterData.prototype, 'replaceWith', removedSelf],
		] as [object, string, (thisNode: Node, ...args: any[]) => Node[]][]
	).forEach(([proto, method, getRemovedNodes]) => {
		const descriptor = Object.getOwnPropertyDescriptor(proto, method)!;
		Object.defineProperty(proto, method, {
			...descriptor,
			value: function patchedRemoval(this: Node, ...args: any[]) {
				const removedNodes = getRemovedNodes(this, ...args).map(
					(node) => [node, node?.nodeType ? getFragmentDocument(node) : undefined] as const,
				);
				const returnVal = descriptor.value.apply(this, args);
				removedNodes.forEach(([node, fragmentDocument]) => setFragmentDocument(node, fragmentDocument));
				return returnVal;
			},
		});
	});
}

function monkeyPatchMiscNodeMethods() {
	// https://developer.mozilla.org/en-US/docs/Web/API/Node/ownerDocument
	Object.defineProperty(Node.prototype, 'ownerDocument', {
		configurable: true,
		enumerable: true,
		get() {
			return getFragmentDocument(this) ?? unpatchedOwnerDocument.call(this);
		},
	});

	// a node that the main document adopts isn't the fragment's any more
	// https://developer.mozilla.org/en-US/docs/Web/API/Document/adoptNode
	const _Document_adoptNode = Document.prototype.adoptNode;
	Document.prototype.adoptNode = function adoptNode<T extends Node>(this: Document, node: T): T {
		return setFragmentDocument(_Document_adoptNode.call(this, node) as T, undefined);
	};

	// The nodes that these methods create belong to the fragment of the node that they are created from.
	// https://developer.mozilla.org/en-US/docs/Web/API/Node/cloneNode
	// https://developer.mozilla.org/en-US/docs/Web/API/Text/splitText
	(
		[
			[Node.prototype, 'cloneNode'],
			[Text.prototype, 'splitText'],
		] as const
	).forEach(([proto, method]) => {
		const unpatchedMethod = proto[method as keyof typeof proto] as (...args: any[]) => Node;
		Object.defineProperty(proto, method, {
			...Object.getOwnPropertyDescriptor(proto, method),
			value: function patchedNodeCreation(this: Node, ...args: any[]) {
				return setFragmentDocument(unpatchedMethod.apply(this, args), getFragmentDocument(this));
			},
		});
	});

	// A range creates its nodes in the document of the node that it starts in. A range that a fragment created starts in
	// the main document until it's set.
	patchedRangeMembers.forEach((method) => {
		const unpatchedMethod = Range.prototype[method] as (...args: any[]) => DocumentFragment;
		Object.defineProperty(Range.prototype, method, {
			...Object.getOwnPropertyDescriptor(Range.prototype, method),
			value: function patchedRangeNodeCreation(this: Range, ...args: any[]) {
				const fragmentDocument =
					this.startContainer === document ? fragmentDocuments.get(this) : getFragmentDocument(this.startContainer);
				return setFragmentDocument(unpatchedMethod.apply(this, args), fragmentDocument);
			},
		});
	});

	// https://developer.mozilla.org/en-US/docs/Web/API/Node/getRootNode
	const _Node_getRootNode = Node.prototype.getRootNode;
	Node.prototype.getRootNode = function getRootNode(options) {
		const realRoot = _Node_getRootNode.call(this);
		const iframeDocument = getIframeDocumentIfWithinReframedDom(realRoot);
		if (iframeDocument) {
			return iframeDocument;
		}
		return !options ? realRoot : _Node_getRootNode.call(this, options);
	};
}

/**
 * The fragments' iframe windows, by the Object.prototype of their realm.
 */
const fragmentWindows = new WeakMap<object, Window & typeof globalThis>();

/**
 * Makes the main window's addEventListener() and removeEventListener() recognize listeners that a fragment created.
 */
export function registerFragmentRealm(iframeWindow: Window & typeof globalThis) {
	fragmentWindows.set(iframeWindow.Object.prototype, iframeWindow);
}

/**
 * Returns the iframe window of the fragment whose code created the listener, or undefined for the host page's listeners.
 *
 * The prototype chain of a function, or of an object with a handleEvent() method, ends with the Object.prototype of the
 * realm it was created in.
 *
 * The listener can be a proxy, whose prototype can't be read once it's revoked, or whose prototype chain never ends. The
 * browser accepts such listeners, so they count as the host page's instead of making addEventListener() throw or hang.
 */
function getListenerFragmentWindow(listener: unknown) {
	if (typeof listener !== 'function' && (typeof listener !== 'object' || listener === null)) return undefined;
	let lastPrototype: object = listener;
	try {
		// far more prototypes than any real listener has
		for (let depth = 0; depth < 100; depth++) {
			const prototype: object | null = Object.getPrototypeOf(lastPrototype);
			if (!prototype) return fragmentWindows.get(lastPrototype);
			lastPrototype = prototype;
		}
	} catch {}
	return undefined;
}

/**
 * Registers the listeners that fragments add to main-realm objects through the fragment's iframe realm.
 *
 * A fragment's DOM lives in the main document, so most of its nodes are main-realm objects whose addEventListener and
 * removeEventListener come from the main realm's EventTarget.prototype. But the fragment's zone.js patches the iframe
 * realm's EventTarget.prototype, so listeners registered through the main realm's methods run outside the fragment's
 * zones, and Angular doesn't run change detection after them (issue #272).
 *
 * What decides is where the listener comes from, and not where its target is. So this covers any target, such as a node
 * that isn't attached to the fragment yet or is inside a nested shadow root, and the host page's own listeners are
 * registered as before, also on nodes inside a fragment. A listener's realm never changes, so it's removed the same way
 * it was added. That matters, because zone.js can only remove the listeners it added.
 *
 * The host page's scripts can replace these methods after this patch is installed. A host's zone.js that loads shortly
 * after the first fragment does, and registers a callback of its own instead of the listener. So the methods are
 * accessors: a replacement becomes the method that the host page's listeners go through, and the fragments' listeners
 * are still recognized first.
 */
function monkeyPatchEventListenerMethods() {
	for (const methodName of ['addEventListener', 'removeEventListener'] as const) {
		type EventListenerMethod = EventTarget[typeof methodName];

		// The methods returned by routeFragmentListeners()
		const routingMethods = new WeakSet<EventListenerMethod>();

		const routeFragmentListeners = (hostMethod: EventListenerMethod): EventListenerMethod => {
			// A script that restores the method it read before replacing it gets back exactly that method, instead of adding
			// another layer around it each time.
			if (routingMethods.has(hostMethod)) return hostMethod;

			const routingMethod = function (this: EventTarget, ...args: Parameters<EventListenerMethod>) {
				const fragmentWindow = getListenerFragmentWindow(args[1]);
				return fragmentWindow
					? // without a target, the iframe realm's method would use the iframe window
						fragmentWindow.EventTarget.prototype[methodName].apply(this ?? window, args)
					: hostMethod.apply(this, args);
			};
			// for stack traces
			Object.defineProperty(routingMethod, 'name', { value: methodName });
			routingMethods.add(routingMethod);
			return routingMethod;
		};

		// A script that wraps the method reads it first, and gets a function that keeps calling the host method from
		// before the replacement. So a wrapper never ends up calling itself.
		let method = routeFragmentListeners(EventTarget.prototype[methodName]);

		Object.defineProperty(EventTarget.prototype, methodName, {
			configurable: true,
			enumerable: true,
			get: () => method,
			set(this: EventTarget, value: EventListenerMethod) {
				if (this === EventTarget.prototype) {
					method = routeFragmentListeners(value);
				} else {
					// assigning to an object that inherits the method gives that object its own, like for a plain method
					Object.defineProperty(this, methodName, { configurable: true, enumerable: true, writable: true, value });
				}
			},
		});
	}
}

function monkeyPatchHistoryAPI() {
	/**
	 * window.location is read-only and non-configurable, so we can't patch it
	 *
	 * In a browsing context with one or more iframes, the history all frames contribute to
	 * is the joint history: https://www.w3.org/TR/2011/WD-html5-20110525/history.html#joint-session-history.
	 * This means that we need to be careful not to add duplicate entries to the
	 * history stack via pushState within the iframe as that would double the
	 * number of history entries that back/forward button would have to work through
	 *
	 * Therefore we do the following:
	 * - Store all the original history functions for both the iframe and the main window.
	 * - intercept all history.pushState history.replaceState calls and replay them in the main window
	 * - update the window.location within the iframe via history.replaceState
	 * - intercept window.addEventListener('popstate', ...) registration and forward it onto the main window
	 * - restore the main window history prototype when the iframe is removed
	 *
	 * Make sure we only patch main window history once
	 */

	const historyMethods: (keyof Omit<History, 'length'>)[] = ['pushState', 'replaceState', 'back', 'forward', 'go'];

	historyMethods.forEach((historyMethod) => {
		const originalFn = window.history[historyMethod];

		Object.defineProperty(window.history, historyMethod, {
			// TODO: come up with a better workaround that a no-op setter that doesn't break Qwik.
			// QwikCity tries to monkey-patch `pushState` and `replaceState` which results in a runtime error:
			//   TypeError: Cannot set property pushState of #<History> which only has a getter
			// https://github.com/QwikDev/qwik/blob/3c5e5a7614c3f64cbf89f1304dd59609053eddf0/packages/qwik-city/runtime/src/spa-init.ts#L127-L135
			set: () => {},
			get: () => {
				return function reframedHistoryGetter() {
					Reflect.apply(originalFn, window.history, arguments);
					window.dispatchEvent(new CustomEvent('reframed:navigate'));
				};
			},
			configurable: true,
		});
	});
}
