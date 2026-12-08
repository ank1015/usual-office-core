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
    // The native file and view name the workload's pictures by asset (CHANGE-ASSET-001); the
    // Word bytes are as they were.
    assert_eq!(
        fingerprint(doc.to_json().as_bytes()),
        (173_662, 0xa916_9a17_7c41_bc85)
    );
    assert_eq!(
        fingerprint(&serde_json::to_vec(&doc.view()).unwrap()),
        (173_924, 0xd513_335e_e78b_8d00)
    );
    assert_eq!(
        fingerprint(&doc.docx("Benchmark").unwrap()),
        (471_980, 0xfd32_3b2c_31bd_d0ed)
    );
}
