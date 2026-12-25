import { test, expect, Locator, Frame } from '@playwright/test';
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
		return {
			element: div.ownerDocument === document,
			body: div.ownerDocument.body === document.body,
			descendant: div.firstChild!.ownerDocument === document,
			svgElement: document.createElementNS('http://www.w3.org/2000/svg', 'svg').ownerDocument === document,
			customElement: document.createElement('x-new').ownerDocument === document,
			text: document.createTextNode('text').ownerDocument === document,
			comment: document.createComment('comment').ownerDocument === document,
			documentFragment: document.createDocumentFragment().ownerDocument === document,
		};
	});
	expect(results).toEqual({
		element: true,
		body: true,
		descendant: true,
		svgElement: true,
		customElement: true,
		text: true,
		comment: true,
		documentFragment: true,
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
		return results;
	});
	expect(results).toEqual({
		'div inserted': true,
		'div moved': true,
		'div removed': true,
		'x-moved inserted': true,
		'x-moved moved': true,
		'x-moved removed': true,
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

test('reframed: node.ownerDocument of a node that moves to another fragment', async ({ page }) => {
	await page.evaluate(() => {
		const otherFragment = document.createElement('web-fragment');
		otherFragment.setAttribute('fragment-id', 'reframed-node');
		otherFragment.setAttribute('src', '/reframed-node/');
		document.body.append(otherFragment);
	});
	await expect(fragment.nth(1).getByRole('heading')).toHaveText('reframed-node fragment');

	const results = await page.evaluate(() => {
		const [fragmentDocument, otherFragmentDocument] = [
			...document.querySelectorAll<HTMLIFrameElement>('iframe[name="wf:reframed-node"]'),
		].map((iframe) => iframe.contentDocument!);
		const element = fragmentDocument.createElement('div');
		const results: Record<string, boolean> = { new: element.ownerDocument === fragmentDocument };
		otherFragmentDocument.body.append(element);
		results['in the other fragment'] = element.ownerDocument === otherFragmentDocument;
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
		'back in its fragment': true,
		'in the app shell': true,
	});
});

test("reframed: node.ownerDocument of the app shell's nodes is its document", async ({ page }) => {
	const results = await page.evaluate(() => {
		const div = document.createElement('div');
		div.attachShadow({ mode: 'open' }).innerHTML = '<p>in a shadow root of the app shell</p>';
		return {
			element: div.ownerDocument === document,
			clone: document.querySelector('h1')!.cloneNode(true).ownerDocument === document,
			text: document.createTextNode('text').ownerDocument === document,
			nestedShadowRoot: div.shadowRoot!.firstChild!.ownerDocument === document,
		};
	});
	expect(results).toEqual({ element: true, clone: true, text: true, nestedShadowRoot: true });
});
