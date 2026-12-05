#[path = "../examples/perf/workloads.rs"]
mod workloads;

// FNV-1a over the exact serialized bytes on d971f79. The generated Word ZIP has fixed dates.
fn fingerprint(bytes: &[u8]) -> (usize, u64) {
    (
        bytes.len(),
        bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, &b| {
            (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
        }),
    )
}

#[test]
fn mixed_document_keeps_native_view_and_word_bytes() {
    let doc = workloads::workload(true);
    assert_eq!(
        fingerprint(doc.to_json().as_bytes()),
        (174_266, 0x1a4b_824a_ee65_a05d)
    );
    assert_eq!(
        fingerprint(&serde_json::to_vec(&doc.view()).unwrap()),
        (180_058, 0x1c44_387d_15f7_25ac)
    );
    assert_eq!(
        fingerprint(&doc.docx("Benchmark").unwrap()),
        (519_508, 0x41d6_5e79_4051_275c)
    );
}
