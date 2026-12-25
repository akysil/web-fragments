import { test, expect, Locator, Frame, Page } from '@playwright/test';
const { beforeEach, step } = test;
import { failOnBrowserErrors, getFragmentContext } from '../playwright.utils';

beforeEach(failOnBrowserErrors);

let fragment: Locator;
let fragmentContext: Frame;

beforeEach(async ({ page }) => {
	await page.goto('/reframed-node/');

	fragment = page.locator('web-fragment');
	fragmentContext = await getFragmentContext(fragment);

	await expect(fragment.getByRole('heading')).toHaveText('reframed-node fragment');
});

test('reframed: node.ownerDocument', async ({ page }) => {
	await step('ensure the test harness app loaded', async () => {
		await expect(page).toHaveTitle('WF Playground: reframed-node');
		await expect(page.locator('h1')).toHaveText('WF Playground: reframed-node');
	});

	const checkboxes = await page.locator('input[type=checkbox]').all();

	//7 in shell app, 6 in fragment
	expect(checkboxes.length).toBe(13);

	for (const checkbox of checkboxes) {
		await expect(checkbox).toBeChecked();
	}
});

test("reframed: node.ownerDocument of a new node is the fragment's document", async () => {
	const results = await fragmentContext.evaluate(() => {
		const div = document.createElement('div');
		div.innerHTML = '<p>parsed into a new element</p>';
		const range = document.createRange();
		const contextualFragment = range.createContextualFragment('<p>parsed by a range</p>');
		range.selectNodeContents(div);
		const clonedContents = range.cloneContents();
		const constructedRange = new Range();
		constructedRange.selectNodeContents(div);
		const attribute = document.createAttribute('title');
		document.createElement('div').setAttributeNode(attribute);
		return {
			element: div.ownerDocument === document,
			body: div.ownerDocument.body === document.body,
			descendant: div.firstChild!.ownerDocument === document,
			svgElement: document.createElementNS('http://www.w3.org/2000/svg', 'svg').ownerDocument === document,
			customElement: document.createElement('x-new').ownerDocument === document,
			text: document.createTextNode('text').ownerDocument === document,
			splitText: document.createTextNode('split text').splitText(5).ownerDocument === document,
			comment: document.createComment('comment').ownerDocument === document,
			documentFragment: document.createDocumentFragment().ownerDocument === document,
			attribute: document.createAttribute('title').ownerDocument === document,
			attributeOfNewElement: attribute.ownerDocument === document,
			attributeOfParsedElement: document.querySelector('input')!.attributes[0].ownerDocument === document,
			rangeContextualFragment: contextualFragment.ownerDocument === document,
			rangeClonedContents: clonedContents.ownerDocument === document,
			rangeExtractedContents: constructedRange.extractContents().ownerDocument === document,
		};
	});
	expect(results).toEqual({
		element: true,
		body: true,
		descendant: true,
		svgElement: true,
		customElement: true,
		text: true,
		splitText: true,
		comment: true,
		documentFragment: true,
		attribute: true,
		attributeOfNewElement: true,
		attributeOfParsedElement: true,
		rangeContextualFragment: true,
		rangeClonedContents: true,
		rangeExtractedContents: true,
	});
});

test("reframed: node.ownerDocument of a cloned node is the fragment's document", async () => {
	const results = await fragmentContext.evaluate(() => {
		const list = document.querySelector('ul')!.cloneNode(true);
		return {
			cloneOfParsed: list.ownerDocument === document,
			descendantOfClone: list.firstChild!.ownerDocument === document,
			cloneOfNew: document.createElement('div').cloneNode().ownerDocument === document,
			cloneOfClone: list.cloneNode().ownerDocument === document,
		};
	});
	expect(results).toEqual({ cloneOfParsed: true, descendantOfClone: true, cloneOfNew: true, cloneOfClone: true });
});

test("reframed: node.ownerDocument of a removed or moved node is the fragment's document", async () => {
	const results = await fragmentContext.evaluate(() => {
		const results: Record<string, boolean> = {};
		for (const tagName of ['div', 'x-moved']) {
			const element = document.createElement(tagName);
			document.body.append(element);
			results[`${tagName} inserted`] = element.ownerDocument === document;
			document.querySelector('ul')!.append(element);
			results[`${tagName} moved`] = element.ownerDocument === document;
			element.remove();
			results[`${tagName} removed`] = element.ownerDocument === document;
		}

		// nodes that the fragment's document didn't create itself
		const div = document.createElement('div');
		div.innerHTML = '<p>parsed into a new element</p>';
		const template = document.createElement('template');
		template.innerHTML = '<p>from a template</p>';
		const templateClone = document.importNode(template.content, true);
		const removed: Record<string, Node> = {
			'child parsed into a new element': div.removeChild(div.firstChild!),
			'template clone': templateClone.firstChild!,
			'new Text()': new Text('text'),
			'new Image()': new Image(),
		};
		document.body.append(templateClone, removed['new Text()'], removed['new Image()']);
		(removed['template clone'] as Element).remove();
		(removed['new Text()'] as Text).remove();
		document.body.removeChild(removed['new Image()']);

		// nodes of the fragment's html, removed in each way that reframed knows of
		const [first, second, third, fourth] = document.querySelectorAll('li');
		first.remove();
		second.replaceWith(document.createElement('li'));
		third.parentNode!.replaceChild(document.createElement('li'), third);
		fourth.parentElement!.replaceChildren();
		Object.assign(removed, {
			'parsed, remove()': first,
			'parsed, replaceWith()': second,
			'parsed, replaceChild()': third,
			'parsed, replaceChildren()': fourth,
			'parsed, descendant of a removed node': first.firstElementChild!,
		});

		for (const [name, node] of Object.entries(removed)) {
			results[name] = node.ownerDocument === document;
		}
		return results;
	});
	expect(results).toEqual({
		'div inserted': true,
		'div moved': true,
		'div removed': true,
		'x-moved inserted': true,
		'x-moved moved': true,
		'x-moved removed': true,
		'child parsed into a new element': true,
		'template clone': true,
		'new Text()': true,
		'new Image()': true,
		'parsed, remove()': true,
		'parsed, replaceWith()': true,
		'parsed, replaceChild()': true,
		'parsed, replaceChildren()': true,
		'parsed, descendant of a removed node': true,
	});
});

test("reframed: node.ownerDocument of a node in a nested shadow root is the fragment's document", async () => {
	const results = await fragmentContext.evaluate(() => {
		const host = document.createElement('div');
		const shadowRoot = host.attachShadow({ mode: 'open' });
		shadowRoot.innerHTML = '<section><p>in a nested shadow root</p></section>';
		const paragraph = shadowRoot.querySelector('p')!;
		const innerShadowRoot = shadowRoot.querySelector('section')!.attachShadow({ mode: 'open' });
		innerShadowRoot.innerHTML = '<p>two shadow roots deep</p>';
		const results: Record<string, boolean> = {
			'new host': paragraph.ownerDocument === document,
			'new host, two shadow roots deep': innerShadowRoot.firstChild!.ownerDocument === document,
		};
		document.body.append(host);
		results['inserted host'] = paragraph.ownerDocument === document;
		results['inserted host, two shadow roots deep'] = innerShadowRoot.firstChild!.ownerDocument === document;
		results['shadow root'] = shadowRoot.ownerDocument === document;
		host.remove();
		return results;
	});
	expect(results).toEqual({
		'new host': true,
		'new host, two shadow roots deep': true,
		'inserted host': true,
		'inserted host, two shadow roots deep': true,
		'shadow root': true,
	});
});

async function addOtherFragment(page: Page) {
	await page.evaluate(() => {
		const otherFragment = document.createElement('web-fragment');
		otherFragment.setAttribute('fragment-id', 'reframed-node');
		otherFragment.setAttribute('src', '/reframed-node/');
		document.body.append(otherFragment);
	});
	await expect(fragment.nth(1).getByRole('heading')).toHaveText('reframed-node fragment');
}

test('reframed: node.ownerDocument of a node that moves to another fragment', async ({ page }) => {
	await addOtherFragment(page);

	const results = await page.evaluate(() => {
		const [fragmentDocument, otherFragmentDocument] = [
			...document.querySelectorAll<HTMLIFrameElement>('iframe[name="wf:reframed-node"]'),
		].map((iframe) => iframe.contentDocument!);
		const element = fragmentDocument.createElement('div');
		const results: Record<string, boolean> = { new: element.ownerDocument === fragmentDocument };
		otherFragmentDocument.body.append(element);
		results['in the other fragment'] = element.ownerDocument === otherFragmentDocument;
		element.remove();
		results['removed from the other fragment'] = element.ownerDocument === otherFragmentDocument;
		fragmentDocument.body.append(element);
		results['back in its fragment'] = element.ownerDocument === fragmentDocument;
		document.body.append(element);
		results['in the app shell'] = element.ownerDocument === document;
		element.remove();
		return results;
	});
	expect(results).toEqual({
		new: true,
		'in the other fragment': true,
		'removed from the other fragment': true,
		'back in its fragment': true,
		'in the app shell': true,
	});
});

test("reframed: node.ownerDocument of a fragment's node that another document takes over", async ({ page }) => {
	await addOtherFragment(page);

	const results = await page.evaluate(() => {
		const [fragmentDocument, otherFragmentDocument] = [
			...document.querySelectorAll<HTMLIFrameElement>('iframe[name="wf:reframed-node"]'),
		].map((iframe) => iframe.contentDocument!);
		const inertDocument = document.implementation.createHTMLDocument();
		const results: Record<string, boolean> = {};
		for (const [name, takingDocument] of [
			['app shell', document],
			['inert document', inertDocument],
		] as const) {
			const adopted = takingDocument.adoptNode(fragmentDocument.createElement('div'));
			results[`adopted by the ${name}`] = adopted.ownerDocument === takingDocument;
			const removed = takingDocument.body.appendChild(fragmentDocument.createElement('div'));
			removed.remove();
			results[`removed from the ${name}`] = removed.ownerDocument === takingDocument;
		}
		const adopted = otherFragmentDocument.adoptNode(fragmentDocument.createElement('div'));
		results['adopted by another fragment'] = adopted.ownerDocument === otherFragmentDocument;
		return results;
	});
	expect(results).toEqual({
		'adopted by the app shell': true,
		'removed from the app shell': true,
		'adopted by the inert document': true,
		'removed from the inert document': true,
		'adopted by another fragment': true,
	});
});

test("reframed: node.ownerDocument of the app shell's nodes is its document", async ({ page }) => {
	const results = await page.evaluate(() => {
		const div = document.createElement('div');
		div.attachShadow({ mode: 'open' }).innerHTML = '<p>in a shadow root of the app shell</p>';
		const heading = document.querySelector('h1')!;
		const clone = heading.cloneNode(true);
		heading.remove();
		return {
			element: div.ownerDocument === document,
			clone: clone.ownerDocument === document,
			text: document.createTextNode('text').ownerDocument === document,
			nestedShadowRoot: div.shadowRoot!.firstChild!.ownerDocument === document,
			removed: heading.ownerDocument === document,
			attribute: document.createAttribute('title').ownerDocument === document,
		};
	});
	expect(results).toEqual({
		element: true,
		clone: true,
		text: true,
		nestedShadowRoot: true,
		removed: true,
		attribute: true,
	});
});
