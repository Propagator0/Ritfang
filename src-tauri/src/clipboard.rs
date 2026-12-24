//! Reading what you copied, with and without its formatting.
//!
//! An ordinary paste needs none of this: the page gets it from the browser engine.
//! But when you press Ctrl+Shift+V, that engine only hands over plain text, and the
//! paste options need both.

use gtk::{Clipboard, SelectionData, gdk};
use serde::Serialize;
use std::{sync::mpsc, time::Duration};
use tauri::AppHandle;

#[derive(Default, Serialize)]
pub struct Copied {
    text: Option<String>,
    html: Option<String>,
}

pub fn read(app: &AppHandle) -> Result<Copied, String> {
    let (answer, wait) = mpsc::channel();
    // The clipboard may only be touched from the window's own thread. It answers
    // later, because the text comes from whichever program you copied it in.
    app.run_on_main_thread(move || {
        let clipboard = Clipboard::get(&gdk::SELECTION_CLIPBOARD);
        clipboard.request_contents(&gdk::Atom::intern("text/html"), move |clipboard, data| {
            let html = decode(data);
            clipboard.request_text(move |_, text| {
                let text = text.map(str::to_owned);
                let _ = answer.send(Copied { text, html });
            });
        });
    })
    .map_err(|e| e.to_string())?;
    // That other program may be stuck. Then it's better to say so than to wait forever.
    wait.recv_timeout(Duration::from_secs(3))
        .map_err(|_| "The clipboard didn't answer. Try copying again.".to_owned())
}

/// Almost everyone sends UTF-8. Some, like older Firefox, send UTF-16 and say so
/// with two bytes at the front.
fn decode(data: &SelectionData) -> Option<String> {
    let bytes = data.data();
    let text = match bytes.as_slice() {
        [] => return None,
        [0xff, 0xfe, rest @ ..] => {
            let units: Vec<u16> =
                rest.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
            String::from_utf16_lossy(&units)
        }
        _ => String::from_utf8_lossy(&bytes).into_owned(),
    };
    Some(text.trim_end_matches('\0').to_owned())
}
