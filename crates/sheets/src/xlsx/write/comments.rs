use super::{Package, Relations, Xml};
use crate::{
    CellRef,
    sheet::Sheet,
    xlsx::comments::{NS, REL},
};
use std::collections::BTreeMap;
use usual_ooxml::xml::Writer;

#[derive(Default)]
pub(super) struct Comments {
    people: BTreeMap<String, String>,
    count: u64,
}
impl Comments {
    fn guid(&mut self) -> String {
        self.count += 1;
        format!("{{78736C78-0000-4000-8000-{:012X}}}", self.count)
    }
}
#[allow(clippy::cast_sign_loss)]
fn timestamp(ms: f64) -> String {
    let (y, m, d) = crate::numfmt::date_of(25569. + (ms / 86_400_000.).floor());
    let within = (ms.round() % 86_400_000.) as u32;
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        within / 3_600_000,
        within / 60_000 % 60,
        within / 1000 % 60,
        within % 1000
    )
}
pub(super) fn threads(sheet: &Sheet, index: usize, p: &mut Package, rels: &mut Relations) {
    if sheet.objects.comments.is_empty() {
        return;
    }
    let mut x = Writer::new();
    x.open("ThreadedComments", &[("xmlns", NS)]);
    for thread in &sheet.objects.comments {
        let mut parent = None;
        for message in &thread.messages {
            let person = if let Some(id) = p.comments.people.get(&message.author) {
                id.clone()
            } else {
                let id = p.comments.guid();
                p.comments.people.insert(message.author.clone(), id.clone());
                id
            };
            let id = p.comments.guid();
            let mut attrs = vec![
                (
                    "ref",
                    CellRef {
                        row: thread.row,
                        col: thread.col,
                    }
                    .to_a1(),
                ),
                ("id", id.clone()),
                ("personId", person),
                ("dT", timestamp(message.at)),
            ];
            if let Some(root) = &parent {
                attrs.push(("parentId", String::clone(root)));
            } else {
                parent = Some(id);
                if thread.resolved {
                    attrs.push(("done", "1".into()));
                }
            }
            x.open_attrs("threadedComment", &attrs);
            x.leaf("text", &[("xml:space", "preserve")], &message.text);
            x.close("threadedComment");
        }
    }
    x.close("ThreadedComments");
    let target = format!("threadedComments/threadedComment{}.xml", index + 1);
    rels.add(
        &format!("{REL}/threadedComment"),
        format!("../{target}"),
        false,
    );
    p.add(
        &format!("xl/{target}"),
        "application/vnd.ms-excel.threadedcomments+xml",
        &x.finish(),
    );
}
pub(super) fn people(p: &mut Package, rels: &mut Relations) {
    if p.comments.people.is_empty() {
        return;
    }
    let mut x = Writer::new();
    x.open("personList", &[("xmlns", NS)]);
    for (name, id) in &p.comments.people {
        x.empty(
            "person",
            &[
                ("displayName", name),
                ("id", id),
                ("userId", id),
                ("providerId", "None"),
            ],
        );
    }
    x.close("personList");
    p.add(
        "xl/persons/person.xml",
        "application/vnd.ms-excel.person+xml",
        &x.finish(),
    );
    rels.add(&format!("{REL}/person"), "persons/person.xml".into(), false);
}
