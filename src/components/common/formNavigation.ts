import React, { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Lets pieces outside the step frame (the "Check your answers" dialog, the "details do not match"
 * dialog) send the customer to a step or a question of the form on the page. The frame
 * (MultiStepForm) listens; only one form is on a page at a time.
 */
export type FormNavigationRequest =
  | { kind: 'field'; path: string; returnToReview?: boolean }
  | { kind: 'step'; index: number; returnToReview?: boolean };

/** What the frame tells the review dialog about its steps. */
export type FormStepInfo = {
  index: number;
  title: string;
  /** Field paths the step asks, as far as can be seen from its questions. */
  fields: string[];
  /** Question wording (lower case, no colon or asterisk) to field path. */
  labels: Record<string, string>;
};

type Listener = (request: FormNavigationRequest) => void;
const listeners = new Set<Listener>();

/** Sends the customer to a question or step. False when no form frame is listening. */
export function requestFormNavigation(request: FormNavigationRequest): boolean {
  listeners.forEach(listener => listener(request));
  return listeners.size > 0;
}

/** For the frame: handle navigation requests while mounted. */
export function useFormNavigationListener(handler: Listener) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const listener: Listener = request => latest.current(request);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
}

let steps: FormStepInfo[] = [];
const stepListeners = new Set<() => void>();

/** For the frame: publish its steps so the review dialog can offer "Change". */
export function publishFormSteps(next: FormStepInfo[]) {
  steps = next;
  stepListeners.forEach(listener => listener());
}

/** The steps of the form on the page (empty when there is none). */
export function useFormSteps(): FormStepInfo[] {
  return useSyncExternalStore(
    listener => { stepListeners.add(listener); return () => { stepListeners.delete(listener); }; },
    () => steps,
    () => steps,
  );
}

/** "First Name:" and "first name *" both become "first name". */
export function normaliseLabel(text: string): string {
  return text.replace(/[*:]+/g, ' ').replace(/\(required\)/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

type AnyProps = Record<string, unknown> & { children?: React.ReactNode };

/** The plain text inside some JSX (strings and numbers only). */
export function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement(node)) return textOf((node.props as AnyProps).children);
  return '';
}

/**
 * The questions in a step's JSX: every element with a string `name` (and its `label`, or the text
 * of a <Label htmlFor>). Fields drawn inside another component's own code cannot be seen.
 */
export function collectStepFields(node: React.ReactNode, out = { fields: [] as string[], labels: {} as Record<string, string> }, depth = 0) {
  if (depth > 40 || node === null || node === undefined || typeof node === 'boolean') return out;
  if (Array.isArray(node)) { node.forEach(child => collectStepFields(child, out, depth + 1)); return out; }
  if (!React.isValidElement(node)) return out;
  const props = (node.props || {}) as AnyProps;
  const name = typeof props.name === 'string' ? props.name : null;
  if (name && !out.fields.includes(name)) out.fields.push(name);
  const label = typeof props.label === 'string' ? props.label : null;
  if (name && label) {
    const key = normaliseLabel(label);
    if (key && !(key in out.labels)) out.labels[key] = name;
  }
  if (typeof props.htmlFor === 'string') {
    const key = normaliseLabel(textOf(props.children));
    if (key && !(key in out.labels)) out.labels[key] = props.htmlFor;
  }
  Object.entries(props).forEach(([key, value]) => {
    if (key === 'children' || React.isValidElement(value) || Array.isArray(value)) collectStepFields(value as React.ReactNode, out, depth + 1);
  });
  return out;
}
