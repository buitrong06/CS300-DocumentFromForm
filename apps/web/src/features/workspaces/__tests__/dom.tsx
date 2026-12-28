import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";

import { AppToastContext } from "../../../shared/ui/toastContext";

export function createTestView(options: { toasts?: boolean } = {}) {
  let container: HTMLDivElement;
  let root: Root;
  const showToast = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  return {
    get container() { return container; },
    /** Spies on `showToast` when the view is created with `{ toasts: true }`. */
    showToast,
    render: async (view: ReactNode) => {
      const content = options.toasts ? (
        <AppToastContext.Provider value={{ showToast }}>{view}</AppToastContext.Provider>
      ) : (
        view
      );
      await act(async () => root.render(content));
    },
    element<T extends Element>(selector: string): T {
      const element = container.querySelector<T>(selector);
      if (!element) throw new Error(`Element missing: ${selector}`);
      return element;
    },
    button(label: string): HTMLButtonElement {
      const button = [...container.querySelectorAll("button")].find(
        (candidate) => candidate.textContent?.trim() === label,
      );
      if (!button) throw new Error(`Button missing: ${label}`);
      return button;
    },
  };
}

export async function typeText(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
  if (!setter) throw new Error("Cannot enter text into this element.");
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export async function click(element: HTMLElement) {
  await act(async () => element.click());
}

/** Collects `showToast` calls from children rendered inside the harness. */
export interface ToastSpy {
  showToast: ReturnType<typeof vi.fn>;
  Provider: (props: { children: ReactNode }) => ReactNode;
  reset: () => void;
}

export function createToastSpy(): ToastSpy {
  const showToast = vi.fn();
  function Provider({ children }: { children: ReactNode }) {
    return (
      <AppToastContext.Provider value={{ showToast }}>{children}</AppToastContext.Provider>
    );
  }
  return { showToast, Provider, reset: () => showToast.mockClear() };
}

/** jsdom does not implement the native dialog methods. Browser tests cover focus. */
export function mockDialogMethods() {
  beforeAll(() => {
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
  });

  afterAll(() => {
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  });
}
