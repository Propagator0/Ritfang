//! Finding, taking and putting things in the binder's tree. Most functions here
//! call themselves on each node's children: that is the natural way to walk
//! something that contains smaller copies of its own shape.

use crate::{Error, Node, NodeId, Result};
use serde::Deserialize;
use std::collections::HashSet;

/// How many levels the binder may have. Our JSON reader refuses files nested
/// more than 128 deep, and each level here uses two. Better to stop you at 50
/// than to save a project that can't be opened again.
pub(crate) const MAX_DEPTH: usize = 50;

/// Where something should go, said relative to a neighbor. That can't go wrong
/// the way "position 7" can when the list has just changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Place {
    Before(NodeId),
    After(NodeId),
    /// As the last child.
    Inside(NodeId),
    /// At the very end of the binder, on the top level.
    End,
}

impl Place {
    pub(crate) fn target(self) -> Option<NodeId> {
        match self {
            Place::Before(id) | Place::After(id) | Place::Inside(id) => Some(id),
            Place::End => None,
        }
    }
}

pub(crate) fn insert(binder: &mut Vec<Node>, node: Node, place: Place) -> Result<()> {
    match place {
        Place::End => binder.push(node),
        Place::Inside(id) => find_mut(binder, id).ok_or(Error::NoSuchDocument)?.children.push(node),
        Place::Before(id) | Place::After(id) => {
            let (parent, index) = locate(binder, id).ok_or(Error::NoSuchDocument)?;
            let siblings = match parent {
                Some(p) => &mut find_mut(binder, p).expect("locate just found it").children,
                None => &mut *binder,
            };
            siblings.insert(index + usize::from(matches!(place, Place::After(_))), node);
        }
    }
    if binder.iter().map(height).max().unwrap_or(0) > MAX_DEPTH {
        return Err(Error::TooDeep);
    }
    Ok(())
}

pub(crate) fn find(nodes: &[Node], id: NodeId) -> Option<&Node> {
    nodes.iter().find_map(|n| if n.id == id { Some(n) } else { find(&n.children, id) })
}

pub(crate) fn find_mut(nodes: &mut [Node], id: NodeId) -> Option<&mut Node> {
    for node in nodes {
        if node.id == id {
            return Some(node);
        }
        if let Some(found) = find_mut(&mut node.children, id) {
            return Some(found);
        }
    }
    None
}

/// The parent of a node (None on the top level) and its position there.
pub(crate) fn locate(nodes: &[Node], id: NodeId) -> Option<(Option<NodeId>, usize)> {
    if let Some(index) = nodes.iter().position(|n| n.id == id) {
        return Some((None, index));
    }
    nodes.iter().find_map(|n| {
        let (parent, index) = locate(&n.children, id)?;
        Some((parent.or(Some(n.id)), index))
    })
}

/// Pull a node out of the tree, children and all.
pub(crate) fn take(nodes: &mut Vec<Node>, id: NodeId) -> Option<Node> {
    if let Some(index) = nodes.iter().position(|n| n.id == id) {
        return Some(nodes.remove(index));
    }
    nodes.iter_mut().find_map(|n| take(&mut n.children, id))
}

/// How many levels a node takes up: 1 if it has no children.
pub(crate) fn height(node: &Node) -> usize {
    1 + node.children.iter().map(height).max().unwrap_or(0)
}

/// Which level a node is on: 1 is the top, 0 means it isn't here.
pub(crate) fn depth_of(nodes: &[Node], id: NodeId) -> usize {
    nodes
        .iter()
        .find_map(|n| {
            if n.id == id {
                return Some(1);
            }
            let below = depth_of(&n.children, id);
            (below > 0).then_some(below + 1)
        })
        .unwrap_or(0)
}

pub(crate) fn collect_ids(nodes: &[Node], into: &mut HashSet<NodeId>) {
    for node in nodes {
        into.insert(node.id);
        collect_ids(&node.children, into);
    }
}
