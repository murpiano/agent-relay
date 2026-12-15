const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const manifest = require('../package.json');

it('ships a PNG icon within Marketplace dimensions', () => {
  const bytes = fs.readFileSync(path.join(__dirname, '..', manifest.icon));
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.ok(width >= 128 && width <= 1024, `Icon width: ${width}`);
  assert.ok(height >= 128 && height <= 1024, `Icon height: ${height}`);
  for (const container of manifest.contributes.viewsContainers.activitybar) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', container.icon)));
  }
});

it('uses a transparent vector for the activity bar mask', () => {
  for (const container of manifest.contributes.viewsContainers.activitybar) {
    assert.equal(path.extname(container.icon), '.svg');
    const svg = fs.readFileSync(path.join(__dirname, '..', container.icon), 'utf8');
    assert.match(svg, /viewBox="0 0 [1-9]\d* [1-9]\d*"/);
    assert.doesNotMatch(svg, /<image\b/, 'No embedded bitmap');
    const visible = svg.replace(/<defs>[\s\S]*?<\/defs>/g, '');
    for (const rect of visible.matchAll(/<rect\b[^>]*>/g)) assert.match(rect[0], /mask="url\(#.+\)"/, 'Background rectangle must be masked');
  }
});
