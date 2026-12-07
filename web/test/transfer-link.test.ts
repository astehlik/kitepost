import assert from 'node:assert/strict';
import { test } from 'node:test';
import { instanceOf, parseTransfer, transferLink, transferRelayHost } from '../src/dc/transfer-link.ts';

const code = 'DCBACKUP5:tok3n&{"node_id":"abc","relay_url":"https://chat.example.org/iroh/","direct_addresses":[]}';

test('the code survives the link', () => {
  const link = transferLink('https://web.example.org/app/?x=1#old', code);
  assert.ok(link.startsWith('https://web.example.org/app/#transfer='), link);
  assert.equal(parseTransfer(link), code);
  assert.equal(parseTransfer(` ${new URL(link).hash} `), code);
  assert.equal(parseTransfer(new URL(link).hash.slice(1)), code);
});

test('accepts the bare code and nothing else', () => {
  assert.equal(parseTransfer(code), code);
  assert.equal(parseTransfer('dcbackup5:x'), 'dcbackup5:x');
  assert.equal(parseTransfer('https://i.delta.chat/#ABC'), undefined);
  assert.equal(parseTransfer('https://web.example.org/#transfer=%E0%A4%A'), undefined);
  assert.equal(parseTransfer('https://web.example.org/#notransfer=DCBACKUP5:x'), undefined);
});

test('only builds links to https or the local machine', () => {
  assert.throws(() => transferLink('http://web.example.org/', code));
  assert.throws(() => transferLink('javascript:alert(1)', code));
  assert.throws(() => transferLink('web.example.org', code));
  assert.ok(transferLink('http://127.0.0.1:8080', code).startsWith('http://127.0.0.1:8080/#transfer='));
  assert.ok(transferLink('https://web.example.org/app', code).startsWith('https://web.example.org/app/#transfer='));
  assert.ok(
    transferLink('https://web.example.org/app/index.html', code).startsWith(
      'https://web.example.org/app/index.html#transfer=',
    ),
  );
});

test('names the iroh relay and the instance', () => {
  assert.equal(transferRelayHost(code), 'chat.example.org');
  assert.equal(transferRelayHost('DCBACKUP5:x'), undefined);
  assert.equal(instanceOf('https://web.example.org/app'), 'https://web.example.org/app/');
  assert.equal(instanceOf('https://web.example.org/app/'), instanceOf('https://WEB.example.org/app'));
  assert.equal(instanceOf('nonsense'), undefined);
});
