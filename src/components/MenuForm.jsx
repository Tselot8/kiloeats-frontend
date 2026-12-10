import { useId, useRef, useState } from "react";
import { validateMenuFields } from "../utils/menu.js";

const MenuForm = ({ initialItem, onSave, saving, error, onCancel, values: controlled, onValuesChange, validate = validateMenuFields,
  limits, showAvailability = false, saveBlocked = false, fieldsLocked = false, recovery = null }) => {
  const prefix = useId();
  const formRef = useRef(null);
  const [localValues, setValues] = useState({
    name: initialItem?.name || "",
    description: initialItem?.description || "",
    price: initialItem?.price == null ? "" : String(initialItem.price),
    image: initialItem?.image || "",
  });
  const values = controlled || localValues;
  const [errors, setErrors] = useState({});
  const change = (event) => {
    const { name, value } = event.target;
    if (onValuesChange) onValuesChange({ ...values, [name]: name === 'isAvailable' ? value === 'true' : value });
    else setValues((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => ({ ...previous, [name]: "" }));
  };
  const submit = (event) => {
    event.preventDefault();
    if (saving || saveBlocked) return;
    const validation = validate(values);
    setErrors(validation);
    const invalid = Object.keys(validation)[0];
    if (invalid) { formRef.current.elements.namedItem(invalid)?.focus(); return; }
    onSave({ name: values.name.trim(), description: values.description.trim(), price: Number(values.price), image: values.image.trim() });
  };
  const fieldProps = (name) => ({
    id: `${prefix}-${name}`, name, value: values[name], onChange: change,
    "aria-invalid": Boolean(errors[name]),
    "aria-describedby": [errors[name] ? `${prefix}-${name}-error` : "", name === "image" ? `${prefix}-image-help` : ""].filter(Boolean).join(" ") || undefined,
  });

  return (
    <form ref={formRef} className="menu-form" onSubmit={submit} noValidate aria-busy={saving}>
      <p className="menu-helper">Food name, description, and price are required.</p>
      {error && <p className="menu-feedback menu-feedback-error" role="alert">{error}</p>}
      {recovery}
      <fieldset disabled={saving || fieldsLocked}>
        <div className="menu-field">
          <label htmlFor={`${prefix}-name`}>Food name <span>(required)</span></label>
          <input {...fieldProps("name")} type="text" required maxLength={limits?.name} data-initial-focus />
          {errors.name && <p id={`${prefix}-name-error`} className="error-text" role="alert">{errors.name}</p>}
        </div>
        <div className="menu-field">
          <label htmlFor={`${prefix}-description`}>Description <span>(required)</span></label>
          <textarea {...fieldProps("description")} rows={3} required maxLength={limits?.description} />
          {errors.description && <p id={`${prefix}-description-error`} className="error-text" role="alert">{errors.description}</p>}
        </div>
        <div className="menu-field">
          <label htmlFor={`${prefix}-price`}>Price in birr <span>(required)</span></label>
          <input {...fieldProps("price")} type="number" min="0" max={limits ? '21474836.47' : undefined} step="0.01" inputMode="decimal" required />
          {errors.price && <p id={`${prefix}-price-error`} className="error-text" role="alert">{errors.price}</p>}
        </div>
        <div className="menu-field">
          <label htmlFor={`${prefix}-image`}>Image URL <span>(optional)</span></label>
          <input {...fieldProps("image")} type="url" inputMode="url" maxLength={limits?.image} />
          <p id={`${prefix}-image-help`} className="menu-helper">Use an http:// or https:// image link. Leave blank to show a placeholder.</p>
          {errors.image && <p id={`${prefix}-image-error`} className="error-text" role="alert">{errors.image}</p>}
        </div>
        {showAvailability && <div className="menu-field"><label htmlFor={`${prefix}-isAvailable`}>Availability</label><select {...fieldProps('isAvailable')} value={String(values.isAvailable)}><option value="true">Available</option><option value="false">Unavailable</option></select>{errors.isAvailable && <p id={`${prefix}-isAvailable-error`} className="error-text" role="alert">{errors.isAvailable}</p>}</div>}
      </fieldset>
      <div className="menu-form-actions">
        <button type="submit" disabled={saving || saveBlocked}>{saving ? "Saving…" : initialItem ? "Save changes" : "Add food"}</button>
        {onCancel && <button type="button" className="button-secondary" onClick={onCancel} disabled={saving}>Cancel</button>}
      </div>
      <p className="menu-saving-status" role="status">{saving ? "Saving your changes. Please wait before closing this form." : ""}</p>
    </form>
  );
};

MenuForm.propTypes = {
  initialItem: (props) => props.initialItem != null && typeof props.initialItem !== "object" ? new Error("MenuForm initialItem must be an object.") : null,
  onSave: (props) => typeof props.onSave !== "function" ? new Error("MenuForm requires onSave.") : null,
  saving: (props) => typeof props.saving !== "boolean" ? new Error("MenuForm requires saving.") : null,
  error: (props) => typeof props.error !== "string" ? new Error("MenuForm requires error text.") : null,
  onCancel: (props) => props.onCancel != null && typeof props.onCancel !== "function" ? new Error("MenuForm onCancel must be a function.") : null,
  values: () => null, onValuesChange: () => null, validate: () => null, limits: () => null,
  showAvailability: () => null, saveBlocked: () => null, fieldsLocked: () => null, recovery: () => null,
};

export default MenuForm;
