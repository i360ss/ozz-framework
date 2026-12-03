(function (window, document) {
    'use strict';

    if (window.OzzValidator) return; // Guard against double-inclusion

    const FormRegistry = {};

    /* =====================================================================
     * Built-in Validators Registry
     * =================================================================== */
    const builtInValidators = {
        required: (el) => {
            if (el.type === 'checkbox' || el.type === 'radio') return el.checked;
            return el.value !== null && el.value !== undefined && el.value.trim() !== '';
        },
        email: (el) => !el.value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(el.value.trim()),
        minlength: (el, param) => !el.value || el.value.length >= parseInt(param, 10),
        maxlength: (el, param) => !el.value || el.value.length <= parseInt(param, 10),
        pattern: (el, param) => !el.value || new RegExp(`^(?:${param})$`).test(el.value),
        match: (el, param) => !el.value || el.value === document.querySelector(param)?.value,
        
        // Number & Digit Blocks
        number: (el) => !el.value || /^-?\d+(\.\d+)?$/.test(el.value.trim()),
        digits: (el) => !el.value || /^\d+$/.test(el.value.trim()),
        integer: (el) => !el.value || /^-?\d+$/.test(el.value.trim()),
        min: (el, param) => !el.value || parseFloat(el.value) >= parseFloat(param),
        max: (el, param) => !el.value || parseFloat(el.value) <= parseFloat(param),
        range: (el, param) => {
            if (!el.value) return true;
            const [min, max] = param.split(',');
            const val = parseFloat(el.value);
            return val >= parseFloat(min) && val <= parseFloat(max);
        },
        
        // Decimal / Currency Validation
        decimal: (el, param) => {
            if (!el.value) return true;
            if (param) {
                const regex = new RegExp(`^-?\\d+\\.\\d{${param}}$`);
                return regex.test(el.value.trim());
            }
            return /^-?\d+\.\d+$/.test(el.value.trim());
        },

        // Character Strings
        alpha: (el) => !el.value || /^[a-zA-Z]+$/.test(el.value.trim()),
        alphanumeric: (el) => !el.value || /^[a-zA-Z0-9]+$/.test(el.value.trim()),
        alphaSpaces: (el) => !el.value || /^[a-zA-Z\s]+$/.test(el.value.trim()),
        
        // Web Formats
        url: (el) => {
            if (!el.value) return true;
            try { new URL(el.value.trim()); return true; } catch (_) { return false; }
        },
        phone: (el) => !el.value || /^\+?[1-9]\d{1,14}$/.test(el.value.replace(/[\s()+-]/g, '')),
        creditcard: (el) => {
            if (!el.value) return true;
            let value = el.value.replace(/\D/g, '');
            let sum = 0, shouldDouble = false;
            for (let i = value.length - 1; i >= 0; i--) {
                let digit = parseInt(value.charAt(i));
                if (shouldDouble) { if ((digit *= 2) > 9) digit -= 9; }
                sum += digit;
                shouldDouble = !shouldDouble;
            }
            return sum % 10 === 0 && value.length >= 13 && value.length <= 19;
        },
        json: (el) => {
            if (!el.value) return true;
            try { JSON.parse(el.value); return true; } catch (_) { return false; }
        },

        // Date Configurations
        date: (el) => !el.value || !isNaN(Date.parse(el.value)),
        dateBefore: (el, param) => {
            if (!el.value) return true;
            const compareTarget = document.querySelector(param)?.value || param;
            return Date.parse(el.value) < Date.parse(compareTarget);
        },
        dateAfter: (el, param) => {
            if (!el.value) return true;
            const compareTarget = document.querySelector(param)?.value || param;
            return Date.parse(el.value) > Date.parse(compareTarget);
        }
    };

    /* =====================================================================
     * UI Mutation Helpers
     * =================================================================== */
    function showError(displayEl, message) {
        clearError(displayEl);
        displayEl.classList.add('error', 'is-invalid');
        displayEl.classList.remove('success', 'is-valid');

        const errorDiv = document.createElement('div');
        errorDiv.className = 'field-error';
        errorDiv.innerText = message;
        displayEl.insertAdjacentElement('afterend', errorDiv);

        displayEl.dispatchEvent(new CustomEvent('ozzValidator:error', { bubbles: true, detail: { message } }));
    }

    function clearError(displayEl) {
        displayEl.classList.remove('error', 'is-invalid');
        const existingError = displayEl.parentNode.querySelector('.field-error');
        if (existingError) existingError.remove();
    }

    function clearValidationState(displayEl) {
        displayEl.classList.remove('error', 'is-invalid', 'success', 'is-valid');
        const existingError = displayEl.parentNode.querySelector('.field-error');
        if (existingError) existingError.remove();
    }

    /* =====================================================================
     * Field & Filter Mapping Utility
     * =================================================================== */
    function getFieldMapping(input) {
        const filterContainer = input.closest('[data-ozz-filter]');
        if (filterContainer) {
            return {
                isFilter: true,
                targetEl: filterContainer.querySelector('[data-ozz-filter-hiddenfield]'),
                displayEl: filterContainer.querySelector('[data-ozz-filter-textfield]')
            };
        }
        return {
            isFilter: false,
            targetEl: input,
            displayEl: input
        };
    }

    function getRulesForInput(targetEl) {
        const form = targetEl.closest('form');
        if (!form) return null;

        // Strip repeater index notation if present (e.g., "items__0__title" -> looks up base rule name or pattern matching)
        let fieldName = targetEl.id || targetEl.name || '';
        
        // Handle repeater dynamic name parsing if rules are registered with base names
        for (const selector in FormRegistry) {
            if (form.matches(selector)) {
                const rulesConfig = FormRegistry[selector];
                
                // 1. Direct match
                if (rulesConfig[fieldName]) return rulesConfig[fieldName];

                // 2. Repeater pattern match (e.g. converting "category__0__name" to look up "category" or base definition)
                if (fieldName.includes('__')) {
                    const parts = fieldName.split('__');
                    // Check if base key matches (e.g. last part or middle parts)
                    const baseKey = parts[parts.length - 1];
                    if (rulesConfig[baseKey]) return rulesConfig[baseKey];
                }
            }
        }
        return null;
    }

    /* =====================================================================
     * Core Validation Logic
     * =================================================================== */
    function validateField(input) {
        if (!input || input.disabled || ['submit', 'button', 'reset'].includes(input.type)) return true;

        const mapping = getFieldMapping(input);
        const { targetEl, displayEl, isFilter } = mapping;
        if (!targetEl || !displayEl) return true;

        if (isFilter && displayEl.value.trim() === '' && !targetEl.closest('[data-ozz-filter]')?.getAttribute('data-ozz-filter-multiple')) {
            if (targetEl.value !== '') {
                targetEl.value = '';
            }
        }

        if (targetEl.type === 'hidden' && !targetEl.hasAttribute('data-ozz-filter-hiddenfield')) return true;

        const rules = getRulesForInput(targetEl);
        if (!rules) {
            clearValidationState(displayEl);
            return true;
        }

        for (const rule of rules) {
            let isValid = true;

            if (typeof rule.rule === 'function') {
                isValid = rule.rule(targetEl);
            } else if (typeof rule.rule === 'string') {
                const colonIndex = rule.rule.indexOf(':');
                const ruleName = colonIndex !== -1 ? rule.rule.substring(0, colonIndex) : rule.rule;
                const param = colonIndex !== -1 ? rule.rule.substring(colonIndex + 1) : null;

                const validator = builtInValidators[ruleName];
                if (validator) {
                    isValid = validator(targetEl, param);
                }
            }

            if (!isValid) {
                showError(displayEl, rule.message || 'Invalid value.');
                return false;
            }
        }

        clearError(displayEl);
        displayEl.classList.add('success', 'is-valid');
        displayEl.dispatchEvent(new CustomEvent('ozzValidator:success', { bubbles: true }));
        return true;
    }

    function validateForm(form) {
        let isFormValid = true;
        // Search globally across the form, including repeater clones
        const inputs = form.querySelectorAll('input:not([type="hidden"]), select, textarea, [data-ozz-filter-hiddenfield]');
        
        inputs.forEach(input => {
            if (!validateField(input)) {
                isFormValid = false;
            }
        });
        return isFormValid;
    }

    /* =====================================================================
     * Global Event Listeners
     * =================================================================== */
    document.addEventListener('input', (e) => {
        if (e.target.matches('input, select, textarea')) {
            validateField(e.target);
        }
    });

    document.addEventListener('change', (e) => {
        if (e.target.matches('input, select, textarea')) {
            validateField(e.target);
        }
    });

    document.addEventListener('ozzFilter:change', (e) => {
        const hiddenField = e.target.closest('[data-ozz-filter-hiddenfield]') || e.target;
        if (hiddenField) {
            validateField(hiddenField);
        }
    });

    // Listen to OzzForm's repeater add event to clean up or bind new elements if needed
    document.addEventListener('ozzRepeater:add', (e) => {
        const newItem = e.detail.item;
        // Optional: clear any lingering error states on newly cloned item elements
        newItem.querySelectorAll('input, select, textarea').forEach(el => clearValidationState(el));
    });

    // Intercept HTMX requests & form submissions
    document.addEventListener('htmx:before:request', (e) => {
        const form = e.target.closest('form');
        if (form && !validateForm(form)) {
            e.preventDefault();
        }
    });

    document.addEventListener('submit', (e) => {
        const form = e.target;
        if (form && form.matches('form')) {
            if (!validateForm(form)) {
                e.preventDefault();
            }
        }
    });

    /* =====================================================================
     * Public API
     * =================================================================== */
    window.OzzValidator = {
        register: (formSelector, rulesConfig) => {
            FormRegistry[formSelector] = rulesConfig;
        },
        validateField,
        validateForm
    };

})(window, document);