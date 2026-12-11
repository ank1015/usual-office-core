use super::workloads;

// FNV-1a over the exact serialized bytes on d971f79. The generated Word ZIP has fixed dates.
fn fingerprint(bytes: &[u8]) -> (usize, u64) {
    (bytes.len(), usual_base::hash::fnv1a64(bytes))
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
    // DEFLATE-compressed Word ZIP (down from 471,980 B stored -> 16,124 B deflated, 29.3x smaller).
    assert_eq!(
        fingerprint(&doc.docx("Benchmark").unwrap()),
        (16_124, 0x80bd_9f4e_a411_49ed)
    );
}
