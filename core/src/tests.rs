use std::collections::HashMap;

use crate::keys::{create_keypair, public_fingerprint, secret_key_to_public_key, to_base64};
use crate::parse::{ParseContext, SymmetricSecretSpec, parse};
use crate::render::{
    Encryption, Gossip, HeaderKind, HeaderSpec, NamedAddr, OutgoingMessage, render,
};

struct Account {
    addr: String,
    secret: String,
    public: String,
    fp: String,
}

fn account(addr: &str) -> Account {
    let secret = create_keypair(addr).unwrap();
    let public = secret_key_to_public_key(secret.clone(), 1_700_000_000, addr, addr).unwrap();
    Account {
        addr: addr.into(),
        secret: to_base64(&secret),
        public: to_base64(&public),
        fp: public_fingerprint(&public),
    }
}

fn message(from: &Account, encryption: Encryption, sign: bool) -> OutgoingMessage {
    OutgoingMessage {
        rfc724_mid: "abc@localhost".into(),
        from_addr: from.addr.clone(),
        from_name: "Alice Ä".into(),
        self_secret_key: from.secret.clone(),
        self_public_key: from.public.clone(),
        to: vec![],
        subject: "Message from Alice".into(),
        text: "Hello\nworld".into(),
        quote: None,
        content_disposition: None,
        headers: vec![HeaderSpec {
            name: "Chat-Version".into(),
            value: "1.0".into(),
            kind: HeaderKind::Raw,
        }],
        gossip: vec![],
        encryption,
        attach_pubkey: true,
        sign,
        compress: true,
        wrap_multipart_mixed: false,
        attachment: None,
        mdn_for: vec![],
        sync_json: None,
        status_update: None,
        keyupdate: false,
        timestamp: 1_800_000_000,
    }
}

fn ctx(acc: &Account, secrets: Vec<SymmetricSecretSpec>) -> ParseContext {
    ParseContext {
        self_addrs: vec![acc.addr.clone()],
        self_secret_key: acc.secret.clone(),
        self_public_key: acc.public.clone(),
        symmetric_secrets: secrets,
        known_keys: HashMap::new(),
    }
}

#[test]
fn key_has_relay_notation() {
    let a = account("alice@example.org");
    let key = crate::keys::public_from_base64(&a.public).unwrap();
    assert_eq!(
        crate::keys::addresses_from_public_key(&key),
        Some(vec!["alice@example.org".to_string()])
    );
    assert!(crate::keys::pubkey_supports_seipdv2(&key));
}

#[test]
fn asymmetric_roundtrip() {
    let alice = account("alice@example.org");
    let bob = account("bob@example.net");
    let mut msg = message(
        &alice,
        Encryption::Asymmetric {
            keys: vec![bob.public.clone()],
        },
        true,
    );
    msg.to = vec![NamedAddr {
        name: "Bob".into(),
        addr: bob.addr.clone(),
    }];
    msg.gossip = vec![Gossip {
        addr: bob.addr.clone(),
        key: bob.public.clone(),
    }];
    let rendered = render(msg).unwrap();
    assert!(!rendered.raw.contains("Hello"));
    assert!(rendered.raw.contains("Subject: [...]"));

    let parsed = parse(rendered.raw.as_bytes(), ctx(&bob, vec![])).unwrap();
    assert!(parsed.encrypted);
    assert_eq!(parsed.signature.as_deref(), Some(alice.fp.as_str()));
    assert!(parsed.intended_recipients.contains(&bob.fp));
    assert_eq!(parsed.text, "Hello\nworld");
    assert_eq!(parsed.from.addr, alice.addr);
    assert_eq!(parsed.from.name, "Alice Ä");
    assert_eq!(
        parsed.headers.get("chat-version").map(String::as_str),
        Some("1.0")
    );
    assert_eq!(
        parsed.headers.get("subject").map(String::as_str),
        Some("Message from Alice")
    );
    assert_eq!(parsed.autocrypt.unwrap().fingerprint, alice.fp);
    assert_eq!(parsed.gossip[0].fingerprint, bob.fp);
    assert_eq!(parsed.recipients[0].addr, bob.addr);
}

#[test]
fn symmetric_securejoin_roundtrip() {
    let alice = account("alice@example.org");
    let bob = account("bob@example.net");
    let secret = format!("securejoin/{}/AUTHTOKEN", alice.fp);

    // Bob -> Alice: unsigned vc-request-pubkey.
    let mut req = message(
        &bob,
        Encryption::Symmetric {
            secret: secret.clone(),
        },
        false,
    );
    req.attach_pubkey = false;
    req.compress = false;
    req.headers = vec![
        HeaderSpec {
            name: "Secure-Join".into(),
            value: "vc-request-pubkey".into(),
            kind: HeaderKind::Raw,
        },
        HeaderSpec {
            name: "Secure-Join-Auth".into(),
            value: "AUTHTOKEN".into(),
            kind: HeaderKind::Text,
        },
    ];
    let raw = render(req).unwrap().raw;
    let parsed = parse(
        raw.as_bytes(),
        ctx(
            &alice,
            vec![SymmetricSecretSpec {
                id: "auth".into(),
                secret: secret.clone(),
                expected_signer: None,
            }],
        ),
    )
    .unwrap();
    assert_eq!(parsed.symmetric_secret_id.as_deref(), Some("auth"));
    assert_eq!(
        parsed.headers.get("secure-join").map(String::as_str),
        Some("vc-request-pubkey")
    );
    assert_eq!(
        parsed.headers.get("secure-join-auth").map(String::as_str),
        Some("AUTHTOKEN")
    );

    // Alice -> Bob: signed vc-pubkey carrying her key.
    let mut resp = message(
        &alice,
        Encryption::Symmetric {
            secret: secret.clone(),
        },
        true,
    );
    resp.compress = false;
    resp.headers = vec![HeaderSpec {
        name: "Secure-Join".into(),
        value: "vc-pubkey".into(),
        kind: HeaderKind::Raw,
    }];
    let raw = render(resp).unwrap().raw;
    let spec = || SymmetricSecretSpec {
        id: "bob".into(),
        secret: secret.clone(),
        expected_signer: Some(alice.fp.clone()),
    };
    let parsed = parse(raw.as_bytes(), ctx(&bob, vec![spec()])).unwrap();
    assert_eq!(parsed.signature.as_deref(), Some(alice.fp.as_str()));
    assert_eq!(
        parsed.headers.get("secure-join").map(String::as_str),
        Some("vc-pubkey")
    );

    // A third party knowing the secret must not be able to impersonate Alice.
    let eve = account("eve@example.com");
    let mut forged = message(
        &eve,
        Encryption::Symmetric {
            secret: secret.clone(),
        },
        true,
    );
    forged.from_addr = alice.addr.clone();
    let raw = render(forged).unwrap().raw;
    assert!(parse(raw.as_bytes(), ctx(&bob, vec![spec()])).is_err());
}

#[test]
fn unencrypted_cannot_carry_protected_securejoin_headers() {
    let alice = account("alice@example.org");
    let bob = account("bob@example.net");
    let mut msg = message(&alice, Encryption::None, false);
    msg.headers.push(HeaderSpec {
        name: "Secure-Join".into(),
        value: "vc-contact-confirm".into(),
        kind: HeaderKind::Raw,
    });
    let raw = render(msg).unwrap().raw;
    let parsed = parse(raw.as_bytes(), ctx(&bob, vec![])).unwrap();
    assert!(!parsed.encrypted);
    assert!(!parsed.headers.contains_key("secure-join"));
}

#[test]
fn underscore_hostnames_are_valid_server_names() {
    assert!(rustls::pki_types::ServerName::try_from("_chatmail.test").is_ok());
}

#[test]
fn backup_secret_key_yields_same_fingerprint() {
    let a = account("alice@example.org");
    let json = crate::import_keypair(
        &a.secret,
        &a.addr,
        "alice@example.org,alice@other.example",
        1_700_000_100,
    )
    .unwrap();
    let v: serde_json::Value = serde_json::from_str(&json).unwrap();
    assert_eq!(v["fingerprint"], a.fp);
    let public = crate::keys::public_from_base64(v["public"].as_str().unwrap()).unwrap();
    assert_eq!(
        crate::keys::addresses_from_public_key(&public).unwrap(),
        ["alice@example.org", "alice@other.example"]
    );
}

#[test]
fn self_mdn_roundtrip() {
    let a = account("alice@example.org");
    let mut msg = message(&a, Encryption::Asymmetric { keys: vec![] }, true);
    msg.mdn_for = vec!["one@localhost".into(), "two@localhost".into()];
    let raw = render(msg).unwrap().raw;
    let ctx = ParseContext {
        self_addrs: vec![a.addr.clone()],
        self_secret_key: a.secret.clone(),
        self_public_key: a.public.clone(),
        symmetric_secrets: vec![],
        known_keys: HashMap::new(),
    };
    let parsed = parse(raw.as_bytes(), ctx).unwrap();
    assert_eq!(parsed.signature.as_deref(), Some(a.fp.as_str()));
    assert_eq!(parsed.mdn_for, ["one@localhost", "two@localhost"]);
}

fn bob_parses(msg: OutgoingMessage, bob: &Account) -> crate::parse::ParsedMessage {
    parse(render(msg).unwrap().raw.as_bytes(), ctx(bob, vec![])).unwrap()
}

#[test]
fn quote_roundtrip() {
    let alice = account("alice@example.org");
    let bob = account("bob@example.net");
    let mut msg = message(
        &alice,
        Encryption::Asymmetric {
            keys: vec![bob.public.clone()],
        },
        true,
    );
    msg.quote = Some("first line\n> nested".into());
    let parsed = bob_parses(msg, &bob);
    assert_eq!(parsed.quote.as_deref(), Some("first line\n> nested"));
    assert_eq!(parsed.text, "Hello\nworld");
}

#[test]
fn leading_angle_bracket_is_not_a_quote() {
    let alice = account("alice@example.org");
    let bob = account("bob@example.net");
    let mut msg = message(
        &alice,
        Encryption::Asymmetric {
            keys: vec![bob.public.clone()],
        },
        true,
    );
    msg.text = "> not a quote".into();
    let parsed = bob_parses(msg, &bob);
    assert_eq!(parsed.quote, None);
    assert_eq!(parsed.text, "> not a quote");
}

#[test]
fn quote_as_core_sends_it() {
    let (quote, text) = crate::parse::split_top_quote("> quoted\r\n>no space\r\n\r\nanswer");
    assert_eq!(quote.as_deref(), Some("quoted\nno space"));
    assert_eq!(text, "answer");
}

#[test]
fn sync_roundtrip() {
    let alice = account("alice@example.org");
    let mut msg = message(
        &alice,
        Encryption::Asymmetric {
            keys: vec![alice.public.clone()],
        },
        true,
    );
    let json = r#"{"items":[{"timestamp":1800000000,"data":{"DeleteMessages":{"msgs":["a@b"]}}}]}"#;
    msg.sync_json = Some(json.into());
    let parsed = bob_parses(msg, &alice);
    assert!(parsed.is_sync);
    assert_eq!(parsed.sync_json.as_deref(), Some(json));
}

#[test]
fn status_update_roundtrip() {
    let alice = account("alice@example.org");
    let bob = account("bob@example.net");
    let mut msg = message(
        &alice,
        Encryption::Asymmetric {
            keys: vec![bob.public.clone()],
        },
        true,
    );
    let json = r#"{"updates":[{"payload":{"action":"vote","vote":[1]},"info":"Alice voted"}]}"#;
    msg.text = "Webxdc Status Update".into();
    msg.status_update = Some(json.into());
    let parsed = bob_parses(msg, &bob);
    assert_eq!(parsed.status_update.as_deref(), Some(json));
    assert!(parsed.attachments.is_empty());
}

#[test]
fn status_update_file_of_an_instance() {
    let raw = "From: alice@example.org\r\nMessage-ID: <i@localhost>\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n\
        --b\r\nContent-Type: text/plain\r\n\r\nhi\r\n\
        --b\r\nContent-Type: application/webxdc+zip\r\nContent-Disposition: attachment; filename=poll.xdc\r\n\r\nPK\r\n\
        --b\r\nContent-Type: application/json\r\nContent-Disposition: attachment; filename=status-update.json\r\n\r\n{\"updates\":[]}\r\n\
        --b--\r\n";
    let bob = account("bob@example.net");
    let parsed = parse(raw.as_bytes(), ctx(&bob, vec![])).unwrap();
    assert_eq!(parsed.status_update.as_deref(), Some("{\"updates\":[]}"));
    let names: Vec<_> = parsed
        .attachments
        .iter()
        .map(|a| a.filename.as_str())
        .collect();
    assert_eq!(names, ["poll.xdc"]);
}

#[test]
fn keyupdate_is_unsigned_and_carries_the_key() {
    let alice = account("alice@example.org");
    let bob = account("bob@example.net");
    let mut msg = message(
        &alice,
        Encryption::Asymmetric {
            keys: vec![bob.public.clone()],
        },
        false,
    );
    msg.keyupdate = true;
    msg.headers = vec![];
    let parsed = bob_parses(msg, &bob);
    assert!(parsed.encrypted);
    assert_eq!(parsed.signature, None);
    assert_eq!(parsed.autocrypt.map(|k| k.fingerprint), Some(alice.fp));
    assert!(parsed.headers["content-type"].contains("disposition-notification"));
}

#[test]
fn merging_keeps_the_newer_relay_list() {
    let secret = create_keypair("alice@example.org").unwrap();
    let both = secret_key_to_public_key(
        secret.clone(),
        4_000_000_000,
        "alice@example.org",
        "alice@example.org,alice@example.net",
    )
    .unwrap();
    let one = secret_key_to_public_key(
        secret,
        4_000_000_100,
        "alice@example.org",
        "alice@example.org",
    )
    .unwrap();
    let newer = crate::keys::merge_public_keys(both.clone(), one.clone()).unwrap();
    assert_eq!(
        crate::keys::addresses_from_public_key(&newer).unwrap(),
        ["alice@example.org"]
    );
    let replayed = crate::keys::merge_public_keys(one, both).unwrap();
    assert_eq!(
        crate::keys::addresses_from_public_key(&replayed).unwrap(),
        ["alice@example.org"]
    );
}

#[test]
fn merging_rejects_another_key() {
    let alice = secret_key_to_public_key(
        create_keypair("alice@example.org").unwrap(),
        1_700_000_000,
        "alice@example.org",
        "alice@example.org",
    )
    .unwrap();
    let bob = secret_key_to_public_key(
        create_keypair("bob@example.net").unwrap(),
        1_700_000_000,
        "bob@example.net",
        "bob@example.net",
    )
    .unwrap();
    assert!(crate::keys::merge_public_keys(alice, bob).is_err());
}
