import test from 'node:test';
import assert from 'node:assert/strict';
import {hasVisibleFocus} from '../scripts/ew08-a11y-focus.mjs';

test('F-03 outline-style none with non-zero width and no shadow is not visible focus', () => {
  assert.equal(hasVisibleFocus({tagName:'BUTTON', outlineStyle:'none', outlineWidth:'3px', boxShadow:'none'}), false);
  assert.equal(hasVisibleFocus({tagName:'BODY', outlineStyle:'none', outlineWidth:'3px', boxShadow:'none'}), false);
});

test('F-03 BODY is excluded even when it carries an outline', () => {
  assert.equal(hasVisibleFocus({tagName:'BODY', outlineStyle:'solid', outlineWidth:'2px', boxShadow:'none'}), false);
  assert.equal(hasVisibleFocus({tagName:'HTML', outlineStyle:'auto', outlineWidth:'1px', boxShadow:'none'}), false);
});

test('F-03 real outline or box-shadow is visible; zero-width/none is not', () => {
  assert.equal(hasVisibleFocus({tagName:'BUTTON', outlineStyle:'solid', outlineWidth:'2px', boxShadow:'none'}), true);
  assert.equal(hasVisibleFocus({tagName:'BUTTON', outlineStyle:'auto', outlineWidth:'1px', boxShadow:'none'}), true);
  assert.equal(hasVisibleFocus({tagName:'BUTTON', outlineStyle:'none', outlineWidth:'0px', boxShadow:'rgb(0,0,0) 0 0 0 2px'}), true);
  assert.equal(hasVisibleFocus({tagName:'BUTTON', outlineStyle:'solid', outlineWidth:'0px', boxShadow:'none'}), false);
});
