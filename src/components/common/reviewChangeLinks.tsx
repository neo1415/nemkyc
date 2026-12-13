import React from 'react';
import { normaliseLabel, textOf, type FormStepInfo } from './formNavigation';

/** Where a Change link goes: a question, or a whole step. */
export type ChangeTarget = { kind: 'field'; path: string } | { kind: 'step'; index: number };

type AnyProps = Record<string, unknown> & { children?: React.ReactNode; className?: string };

const words = (text: string) => normaliseLabel(text).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
/** "companyAddress" or "directors.0.address" as words: ["company", "address"]. */
const pathWords = (path: string) => words((path.split('.').pop() ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2'));

/** Questions in a step whose wording or key holds every word of a short review label ("Address" for "Company Address"). */
function looseMatches(key: string, step: FormStepInfo): string[] {
  const want = words(key);
  if (want.length === 0) return [];
  const hits = new Set<string>();
  for (const [label, path] of Object.entries(step.labels)) {
    const have = new Set([...words(label), ...pathWords(path)]);
    if (want.every(w => have.has(w))) hits.add(path);
  }
  return [...hits];
}

/**
 * The field a review label ("First Name:") stands for, from the questions the steps ask. The step
 * of the section the label sits in is searched first, so "Address" under Company Information is
 * the company address and not a director's.
 */
export function fieldForLabel(label: string, steps: FormStepInfo[], preferStep = -1): string | undefined {
  const key = normaliseLabel(label);
  if (!key) return undefined;
  const preferred = steps.find(step => step.index === preferStep);
  if (preferred) {
    if (preferred.labels[key]) return preferred.labels[key];
    const hits = looseMatches(key, preferred);
    if (hits.length === 1) return hits[0];
    // Several questions here could be meant ("Address": company or email address): rather than
    // guess, or pick a same-named question in another step, the link goes to the step itself.
    if (hits.length > 1) return undefined;
  }
  for (const step of steps) if (step.labels[key]) return step.labels[key];
  return undefined;
}

/** The step a review section belongs to: by its title, or by the first question found in it. */
export function stepForSection(title: string, fieldPaths: string[], steps: FormStepInfo[]): number {
  const key = normaliseLabel(title);
  const byTitle = steps.find(step => {
    const stepKey = normaliseLabel(step.title);
    return stepKey === key || (key.length > 3 && (stepKey.includes(key) || key.includes(stepKey)));
  });
  if (byTitle) return byTitle.index;
  for (const path of fieldPaths) {
    const step = steps.find(s => s.fields.some(f => f === path || path.startsWith(`${f}.`) || f.startsWith(`${path}.`)));
    if (step) return step.index;
  }
  return -1;
}

export function ChangeLink({ onClick, what }: { onClick: () => void; what: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Change ${what}`}
      className="ml-2 inline-flex min-h-[32px] items-center rounded px-1 text-sm font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      data-testid="review-change"
    >
      Change
    </button>
  );
}

const isHeading = (el: React.ReactElement) => typeof el.type === 'string' && /^h[2-5]$/.test(el.type);

/** A review label: a short piece of text ending in a colon, e.g. <span>First Name:</span>. */
const labelText = (el: React.ReactElement): string | null => {
  if (typeof el.type !== 'string' || isHeading(el)) return null;
  const text = textOf((el.props as AnyProps).children).trim();
  return text.length > 1 && text.length < 90 && text.endsWith(':') ? text : null;
};

/** Field paths whose labels appear somewhere inside some JSX. */
function fieldsInside(node: React.ReactNode, steps: FormStepInfo[], out: string[] = [], depth = 0): string[] {
  if (depth > 30 || !node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach(child => fieldsInside(child, steps, out, depth + 1)); return out; }
  if (!React.isValidElement(node)) return out;
  const label = labelText(node);
  const path = label ? fieldForLabel(label, steps) : undefined;
  if (path) out.push(path);
  fieldsInside((node.props as AnyProps).children, steps, out, depth + 1);
  return out;
}

/**
 * Adds "Change" links to a review written as JSX (each form's own "Check your answers" layout):
 * one next to each section heading, going to that section's step, and one after each answer
 * whose label matches a question, going to that question. Nothing else in the layout changes.
 */
export function withChangeLinks(node: React.ReactNode, steps: FormStepInfo[], onChange: (target: ChangeTarget, what: string) => void): React.ReactNode {
  if (steps.length === 0) return node;
  const visit = (current: React.ReactNode, depth: number, inherited: number): React.ReactNode => {
    if (depth > 30 || current === null || current === undefined || typeof current !== 'object') return current;
    if (Array.isArray(current)) return visitChildren(current, depth, inherited, false);
    if (!React.isValidElement(current)) return current;
    const props = current.props as AnyProps;
    if (props.children === undefined || typeof props.children === 'function') return current;
    const children = React.Children.toArray(props.children);
    const heading = children.find(child => React.isValidElement(child) && isHeading(child));
    const own = heading ? stepForSection(textOf(heading), fieldsInside(children, steps), steps) : -1;
    const sectionStep = own >= 0 ? own : inherited;
    return React.cloneElement(current, undefined, ...visitChildren(children, depth, sectionStep, !!heading));
  };

  const visitChildren = (children: React.ReactNode[], depth: number, sectionStep: number, hasHeading: boolean): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (React.isValidElement(child) && isHeading(child) && hasHeading && sectionStep >= 0) {
        const title = textOf((child.props as AnyProps).children).trim();
        out.push(
          <div key={`${child.key ?? i}-change`} className="flex flex-wrap items-baseline justify-between gap-2">
            {child}
            <ChangeLink what={title} onClick={() => onChange({ kind: 'step', index: sectionStep }, title)} />
          </div>,
        );
        continue;
      }
      const label = React.isValidElement(child) ? labelText(child) : null;
      const path = label ? fieldForLabel(label, steps, sectionStep) : undefined;
      // An answer whose question cannot be told apart still gets a link, to its section's step.
      const target: ChangeTarget | null = path ? { kind: 'field', path } : label && sectionStep >= 0 ? { kind: 'step', index: sectionStep } : null;
      const next = children[i + 1];
      if (target && label) {
        const what = label.replace(/:$/, '');
        const link = <ChangeLink key={`change-${path ?? `${sectionStep}-${what}`}`} what={what} onClick={() => onChange(target, what)} />;
        out.push(child);
        if (React.isValidElement(next) && typeof next.type === 'string') {
          // Put the link inside the answer, after the value.
          out.push(React.cloneElement(next, undefined, ...React.Children.toArray((next.props as AnyProps).children), link));
          i++;
        } else {
          out.push(link);
        }
        continue;
      }
      out.push(visit(child, depth + 1, sectionStep));
    }
    return out;
  };

  return visit(node, 0, -1);
}
