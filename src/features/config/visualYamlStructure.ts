import {
  isAlias,
  isMap,
  isNode,
  isScalar,
  parseDocument,
  visit,
  type Node,
  type YAMLSeq,
} from 'yaml';
import { ConfigDraftConflictError } from '@/services/api/configPatch';

// Copying anchored descendants would shadow their definitions. Moving an alias
// could also bind it to a different anchor at its destination.
export function assertPortable(node: unknown, path: readonly string[]) {
  if (!isNode(node)) return;
  visit(node, {
    Node: (_, child) => {
      if (isAlias(child) || child.anchor)
        throw new ConfigDraftConflictError(path, 'unsafe_yaml_structure');
    },
  });
}

export function prepareParents(
  doc: ReturnType<typeof parseDocument>,
  root: readonly string[],
  create: boolean
) {
  for (let i = 1; i <= root.length; i++) {
    const path = root.slice(0, i);
    const node = doc.getIn(path, true);
    if (isAlias(node)) {
      const target = node.resolve(doc);
      if (!isMap(target)) throw new ConfigDraftConflictError(path, 'unsafe_yaml_structure');
      const copy = target.clone();
      delete copy.anchor;
      assertPortable(copy, path);
      doc.setIn(path, copy);
    } else if (isMap(node)) {
      if (node.anchor) throw new ConfigDraftConflictError(path, 'unsafe_yaml_structure');
    } else if (node === undefined || (isScalar(node) && node.value === null && !node.anchor)) {
      if (!create) return;
      doc.setIn(path, doc.createNode({}));
    } else {
      throw new ConfigDraftConflictError(path, 'unsafe_yaml_structure');
    }
  }
}

export function deleteIfMapEmpty(
  doc: ReturnType<typeof parseDocument>,
  path: readonly string[]
): void {
  const value = doc.getIn(path, true);
  // Aliases elsewhere may still need an anchored map.
  if (!isMap(value) || value.anchor) return;
  if (value.items.length === 0) deletePathInDoc(doc, path);
}

/** Prune only ancestors made empty by this deletion; keep unknown sibling nodes. */
export function deletePathInDoc(
  doc: ReturnType<typeof parseDocument>,
  path: readonly string[]
): void {
  doc.deleteIn(path);
  if (path.length > 1) deleteIfMapEmpty(doc, path.slice(0, -1));
}

export function preserveNodeComments(previous: Node | null | undefined, next: Node): Node {
  if (!previous) return next;
  next.comment = previous.comment;
  next.commentBefore = previous.commentBefore;
  next.spaceBefore = previous.spaceBefore;
  return next;
}

export function replaceSequenceItems(seq: YAMLSeq, items: Node[]): void {
  const originalItems = [...seq.items] as Node[];
  const comments = new Map<Node, string | null | undefined>();
  originalItems.forEach((item, index) => {
    comments.set(item, index === 0 ? seq.commentBefore : item.commentBefore);
  });

  items.forEach((item) => {
    item.commentBefore = comments.get(item);
  });
  seq.items = items;
  seq.commentBefore = items.length > 0 ? items[0].commentBefore : undefined;
  if (items[0]) items[0].commentBefore = undefined;
}

/** Create the maps above `path`. An aliased parent is copied, never emptied. */
export function ensureParents(doc: ReturnType<typeof parseDocument>, path: readonly string[]) {
  for (let i = 1; i < path.length; i++) {
    const parent = path.slice(0, i);
    const old = doc.getIn(parent, true);
    if (isAlias(old)) prepareParents(doc, parent, true);
    else if (!isMap(old)) {
      doc.setIn(parent, preserveNodeComments(isNode(old) ? old : undefined, doc.createNode({})));
    }
  }
}
