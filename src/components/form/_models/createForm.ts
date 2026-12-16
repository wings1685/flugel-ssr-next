"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as v from "valibot";

type FormErrorValues = string[] | undefined;
export type FormErrors = Record<string, FormErrorValues>;
type BindElementKey = string;
type BindElements = Record<BindElementKey, HTMLElement[]>;
type BindElementStatus = { initialValue: unknown, value: unknown, isDirty: boolean, hasInjectedError: boolean };
type BindElementsStatus = Record<BindElementKey, BindElementStatus>;
type ScrollTargets = { el: HTMLElement, top: number }[];
type Is = boolean;

type CreateFormProps<T> = {
	initialValues: T;
	schema: v.GenericSchema<T>;
	initialDirty?: boolean;
	scrollGap?: number;
};

const isServer = typeof window === 'undefined';

const isCheckable = (el: HTMLElement) => ['checkbox', 'radio'].includes(el.getAttribute('type') ?? '');
const getElementValue = (el: HTMLElement) => {
	if (isCheckable(el)) {
		return (+('checked' in el && el.checked ? el.checked : false)).toString();
	} else {
		return 'value' in el && el.value ? el.value.toString() : '';
	}
};

export const useForm = <T extends object>(props: CreateFormProps<T>) => {
	const { initialValues, schema, initialDirty = false, scrollGap = 0 } = props;

	const [ data, setData ] = useState<T>(structuredClone(initialValues));

	const bindElements = useRef<BindElements>({});
	const bindElementsStatus = useRef<BindElementsStatus>({});
	const addElementStatus = (key: BindElementKey, el: HTMLElement) => {
		const value = getElementValue(el);
		if (bindElementsStatus.current[key]) {
			const mergedValues = `${bindElementsStatus.current[key].value}${value}`;
			bindElementsStatus.current[key].initialValue = mergedValues;
			bindElementsStatus.current[key].value = mergedValues;
		} else {
			bindElementsStatus.current[key] = { initialValue: value, isDirty: false, value: value, hasInjectedError: false };
		}
	};
	const updateElementsStatus = () => {
		const statuses = Object.entries(bindElementsStatus.current);
		const dirtyKeys: BindElementKey[] = [];
		const changedKeys: BindElementKey[] = [];
		for (const [key, status] of statuses) {
			if (!bindElements.current[key]) continue;

			const value = bindElements.current[key].map(el => getElementValue(el)).join('');
			if (value === status.value) continue;

			if (value !== status.initialValue && !status.isDirty) {
				dirtyKeys.push(key);
				bindElementsStatus.current[key].isDirty = true;
			} else if (status.isDirty) {
				dirtyKeys.push(key);
			}
			changedKeys.push(key);
			bindElementsStatus.current[key].value = value;
		}

		return { dirtyKeys, changedKeys };
	};

	const bindElement = <T>(el: T) => {
		const element = el as HTMLElement;
		if (!element) return;

		const key = 'name' in element && element.name ? element.name.toString() : element.dataset.el ?? '';
		if (!key) return;

		if (isCheckable(element)) {
			const elements = bindElements.current[key] as HTMLInputElement[];
			const elInput = element as HTMLInputElement;
			if (elements?.find(element => element.value === elInput.value)) return;
		} else {
			if (bindElements.current[key]) return;
		}
		if (!bindElements.current[key]) bindElements.current[key] = [];
		bindElements.current[key].push(element);
		addElementStatus(key, element);
	};
	const resetBindElements = () => {
		bindElements.current = {};
		bindElementsStatus.current = {};
	};

	const [ handledDirty, setDirty ] = useState<Is>(initialDirty);
	const isDirty = useMemo(() => {
		return !!(handledDirty || JSON.stringify(data) !== JSON.stringify(initialValues));
	}, [ handledDirty, data, initialValues ]);

	const [ injectedErrors, setInjectedErrors ] = useState<FormErrors>({});
	const injectErrors = (values: FormErrors) => {
		Object.keys(values).filter(key => bindElementsStatus.current[key]).forEach(key => {
			bindElementsStatus.current[key].hasInjectedError = true;
		});
		setInjectedErrors(values);
	};
	const validate = useCallback((values: T) => {
		const result = v.safeParse(schema, values);
		if (!isDirty || result.success) return {};

		const issues = v.flatten<typeof schema>(result.issues);
		let receivedErrors: FormErrors = {};
		if (issues.root) receivedErrors._root = issues.root;
		if (issues.nested) receivedErrors = { ...receivedErrors, ...issues.nested };

		return receivedErrors;
	}, [ isDirty, schema ]);
	const squeezeErrors = useCallback((validationErrors: FormErrors, injectedErrors: FormErrors) => {
		const { dirtyKeys, changedKeys } = updateElementsStatus();
		changedKeys.filter(key => bindElementsStatus.current[key].hasInjectedError).forEach(key => {
			bindElementsStatus.current[key].hasInjectedError = false;
		});
		const squeezedInjectedErrors = Object.fromEntries(Object.keys(injectedErrors)
			.filter(key => !dirtyKeys.includes(key) || bindElementsStatus.current[key].hasInjectedError)
			.map(key => [ key, injectedErrors[key] ]));
		const dirtyErrors = Object.fromEntries(Object.keys(validationErrors).map(key => (
			[ key, bindElementsStatus.current[key] && bindElementsStatus.current[key].isDirty ? validationErrors[key] : undefined ]
		)));

		return { ...squeezedInjectedErrors, ...dirtyErrors };
	}, []);
	const buildErrors = useCallback((values: T, injectedErrors: FormErrors) => {
		const validationErrors = validate(values);

		return squeezeErrors(validationErrors, injectedErrors);
	}, [ squeezeErrors, validate ]);
	const [ errors, setErrors ] = useState<FormErrors>({});
	const errorsTotal = useRef(0);
	const errorKeys = useRef<(keyof FormErrors)[]>([]);
	useEffect(() => {
		const setErrorsByChanged = () => {
			const errors = buildErrors(data, injectedErrors);
			setErrors(errors);
			errorKeys.current = Object.keys(errors);
			errorsTotal.current = errorKeys.current.length;
		};
		setErrorsByChanged();
	}, [ buildErrors, data, injectedErrors ]);

	const [ isSubmitting, setSubmitting ] = useState<Is>(false);

	const isValid = useMemo(() => {
		return Object.keys(errors).length === 0;
	}, [ errors ]);

	const isSubmitDisabled = useMemo(() => {
		return !!(!isValid || !isDirty || isSubmitting);
	}, [ isValid, isDirty, isSubmitting ]);

	const scrollByErrors = () => {
		if (isServer) return;
		if (Object.keys(bindElements.current).length === 0) return;
		if (errorsTotal.current === 0) return;

		const scrollTargets: ScrollTargets = errorKeys.current.filter(key => bindElements.current[key]?.length > 0).map(key => {
			const el = bindElements.current[key][0];

			return { el: el, top: el.getBoundingClientRect().top };
		});
		if (scrollTargets.length === 0) return;

		scrollTargets.sort((a, b) => a.top - b.top);
		window.scrollTo({ top: scrollTargets[0].top - scrollGap, behavior: 'smooth' });
	};

	const onSubmit = (handler?: () => void | Promise<void>) => async (e: React.SubmitEvent) => {
		if (!e.currentTarget || !(e.currentTarget instanceof HTMLFormElement) || isServer) return;

		const action = new URL(e.currentTarget.action);
		const current = new URL(window.location.href);

		if (action.href === current.href) e.preventDefault();
		if (isSubmitDisabled) return;

		setSubmitting(true);

		try {
			await handler?.();
		} finally {
			setSubmitting(false);
			scrollByErrors();
		}
	};

	const reset = () => {
		setData(structuredClone(initialValues));
		injectErrors({});
		setDirty(initialDirty);
		resetBindElements();
	};

	return {
		data, setData,
		errors,
		setErrors: injectErrors,
		isValid,
		isDirty, setDirty,
		isSubmitting, setSubmitting, isSubmitDisabled,
		bindElement,
		reset, onSubmit,
	};
};
