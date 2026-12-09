from playwright.sync_api import expect

from helpers import reload_and_unlock

COPY_TO_OLD_DB = """async () => {
    const open = (name, upgrade) => new Promise((resolve, reject) => {
        const r = indexedDB.open(name, 1);
        if (upgrade) r.onupgradeneeded = () => upgrade(r.result);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
    const done = tx => new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
    });
    const from = await open('postmaennche');
    const to = await open('kitepost', db => {
        db.createObjectStore('meta');
        db.createObjectStore('records');
    });
    let count = 0;
    for (const name of ['meta', 'records']) {
        const store = from.transaction(name).objectStore(name);
        const [keys, values] = await Promise.all(
            [store.getAllKeys(), store.getAll()].map(r => new Promise(resolve => (r.onsuccess = () => resolve(r.result)))),
        );
        const tx = to.transaction(name, 'readwrite');
        keys.forEach((key, i) => tx.objectStore(name).put(values[i], key));
        await done(tx);
        count += keys.length;
    }
    const tx = to.transaction('records', 'readwrite');
    for (let i = 0; i < 120; i++) tx.objectStore('records').put({ n: i }, `test/${i}`);
    await done(tx);
    from.close();
    to.close();
    return count;
}"""


def test_profile_and_settings_move_from_the_old_name(web):
    page = web.page
    reload_and_unlock(page, stay_unlocked=True)
    assert page.evaluate(COPY_TO_OLD_DB) > 5
    page.evaluate("""() => {
        localStorage.removeItem('postmaennche-theme');
        localStorage.setItem('kitepost-theme', 'dark');
        document.cookie = 'postmaennche_lang=; Path=/; Max-Age=0';
        document.cookie = 'kitepost_lang=de; Path=/; Max-Age=31536000';
    }""")

    # The open tab reloads when its database is deleted and finds only the old one.
    page.evaluate("() => { indexedDB.deleteDatabase('postmaennche'); }")

    expect(page.locator(".chatlist li", has_text="Phone")).to_be_visible()
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    expect(page.locator("html")).to_have_attribute("lang", "de")
    assert page.evaluate("() => localStorage.getItem('kitepost-theme')") is None
    assert "kitepost_lang" not in page.evaluate("() => document.cookie")
    moved = page.evaluate("""() => new Promise(resolve => {
        indexedDB.open('postmaennche').onsuccess = e => {
            const r = e.target.result.transaction('records').objectStore('records').count(IDBKeyRange.bound('test/', 'test/\\uffff'));
            r.onsuccess = () => { e.target.result.close(); resolve(r.result); };
        };
    })""")
    assert moved == 120
    names = page.evaluate("async () => (await indexedDB.databases()).map(d => d.name)")
    assert "kitepost" not in names
