import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * Runs a hook in a real client renderer, so effects, cleanups and rerenders happen.
 * The harness renders nothing, so a stub container is all React DOM needs.
 */
export async function mountHook<Props, Result>(
  useHook: (props: Props) => Result,
  initialProps: Props
) {
  const scope = globalThis as unknown as Record<string, unknown>;
  const previous = { window: scope.window, act: scope.IS_REACT_ACT_ENVIRONMENT };
  // React DOM saves and restores the focused element around each commit.
  scope.window = { HTMLIFrameElement: class {}, ...(previous.window as object | undefined) };
  scope.IS_REACT_ACT_ENVIRONMENT = true;

  const listeners = { addEventListener() {}, removeEventListener() {} };
  const container = {
    ...listeners,
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: { ...listeners, nodeType: 9 },
  };

  const result = {} as { current: Result };
  function Harness({ props }: { props: Props }) {
    result.current = useHook(props);
    return null;
  }
  const root = createRoot(container as unknown as Element);
  const rerender = (props: Props) =>
    act(async () => root.render(createElement(Harness, { props })));
  await rerender(initialProps);

  return {
    result,
    rerender,
    async unmount() {
      await act(async () => root.unmount());
      scope.window = previous.window;
      scope.IS_REACT_ACT_ENVIRONMENT = previous.act;
    },
  };
}
