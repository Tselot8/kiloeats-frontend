import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { submitAuth, validateAuthFields } from "../utils/auth.js";
import { CAMPUSES } from '../utils/studentBrowsing.js';
import { identityDestination, safeReturnPath } from '../utils/identity.js';
import { useIdentity } from '../context/IdentityContext.js';
import campusFood from '../images/ethiopian/beyainatu-photo.jpg';

const AuthScreen = ({ mode, service }) => {
  const signup = mode === "signup";
  const { identity, authService, authenticate, authPending, reload } = useIdentity();
  const navigate = useNavigate();
  const signedIn = identity.status === 'ready' && identity.role !== 'guest';
  const [params] = useSearchParams();
  const requested = safeReturnPath(params.get('returnTo'));
  const prefix = useId();
  const formRef = useRef(null);
  const feedbackRef = useRef(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const previousIdentity = useRef(null);
  const [values, setValues] = useState({ name: "", email: "", campusId: "", password: "", confirmPassword: "" });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const available = (service || authService).available === true;
  const fields = signup ? [
    { name: "name", label: "Name", type: "text", autoComplete: "name" },
    { name: "email", label: "Email", type: "email", autoComplete: "email" },
    { name: "campusId", label: "Campus", type: "select" },
    { name: "password", label: "Password", type: "password", autoComplete: "new-password" },
    { name: "confirmPassword", label: "Confirm password", type: "password", autoComplete: "new-password" },
  ] : [
    { name: "email", label: "Email", type: "email", autoComplete: "username" },
    { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
  ];

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (feedback) feedbackRef.current?.focus(); }, [feedback]);
  useEffect(() => {
    if (identity.status === 'loading') return;
    const principal = `${identity.role}:${identity.user?.id || ''}`;
    if (identity.status === 'unavailable' || (previousIdentity.current !== null && principal !== previousIdentity.current)) {
      setValues((previous) => ({ ...previous, password: '', confirmPassword: '' }));
    }
    if (identity.status === 'ready') previousIdentity.current = principal;
  }, [identity.status, identity.role, identity.user?.id]);

  const change = (event) => {
    const { name, value } = event.target;
    setValues((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => ({ ...previous, [name]: "", ...(name === "password" ? { confirmPassword: "" } : {}) }));
    setFeedback(null);
  };
  const submit = async (event) => {
    event.preventDefault();
    if (inFlight.current) return;
    const validation = validateAuthFields(mode, values);
    setErrors(validation);
    const invalid = Object.keys(validation)[0];
    if (invalid) { formRef.current.elements.namedItem(invalid)?.focus(); return; }
    inFlight.current = true;
    setSubmitting(true);
    setFeedback(null);
    // Keep secrets only in this attempt's ephemeral adapter call, never in storage.
    setValues((previous) => ({ ...previous, password: "", confirmPassword: "" }));
    try {
      const result = service ? await submitAuth(mode, values, service) : await authenticate(mode, values);
      if (!mounted.current) return;
      if (result.state === 'success' && !signup && !service) {
        navigate(identityDestination(result.identity, params.has('returnTo') ? requested : undefined), { replace: true });
        return;
      }
      const knownError = {
        INVALID_CREDENTIALS: 'Email or password is incorrect.',
        REGISTRATION_UNAVAILABLE: 'Unable to register these account details. You can try signing in instead.',
        CSRF_REJECTED: 'The security check was rejected. No request will be repeated automatically. Re-enter your password to make a new attempt.',
        ORIGIN_REJECTED: 'The authentication origin is not configured. Check the local frontend/backend setup.',
        RATE_LIMITED: 'Too many attempts. Wait before making another request.',
        AUTH_BUSY: 'Authentication is busy. Try again shortly.',
      }[result.code];
      const message = result.state === "success"
        ? service ? `${signup ? "Signup" : "Login"} fixture completed. No real session has been established.` : 'Student account created. You are not signed in. Log in to continue; student verification has not been submitted.'
        : result.state === "unavailable"
          ? `${signup ? "Signup" : "Login"} is unavailable. No details were sent.`
          : result.uncertain ? 'The request outcome could not be confirmed. It was not repeated. Check your current session or try signing in before attempting registration again.'
          : knownError || (signup
            ? "Signup could not be completed. Your other details are kept. Re-enter both passwords to try again."
            : "Login could not be completed. Your email is kept. Re-enter your password to try again.");
      setFeedback({ state: result.state, message });
    } finally {
      inFlight.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };

  return (
    <section className={`auth-page auth-page-${mode}`} aria-labelledby={`${prefix}-heading`}>
      <div className="auth-intro">
        <p className="auth-eyebrow">Your KiloEats account</p>
        <h2 id={`${prefix}-heading`}>{signup ? "Create a student account" : "Welcome back"}</h2>
        <p>{signup ? "Create your account with one of the four supported campuses. Student verification is a separate step." : "Shared login for students, restaurant staff and platform admins."}</p>
        <figure className="auth-editorial-photo"><img src={campusFood} alt="" /><figcaption>Beyainatu · Dawityirga · CC BY-SA 4.0</figcaption></figure>
      </div>
      <div className="auth-card">
        {feedback && <div ref={feedbackRef} tabIndex={-1} className={`auth-feedback auth-feedback-${feedback.state}`} role={feedback.state === "error" ? "alert" : "status"}>{feedback.message}{feedback.state === 'error' && <p><button type="button" className="button-secondary" onClick={reload}>Check current session</button></p>}</div>}
        {signedIn ? <div className="auth-form"><h3>Signed in as {identity.user.name}</h3><p>Your role and access come from the server. Assigned restaurant profiles, menus and admin restaurant access are connected; ordering and student verification reviews remain unavailable.</p><Link className="button-link" to={identityDestination(identity, params.has('returnTo') ? requested : undefined)}>Continue to your workspace</Link><p>Use Log out in the header to switch accounts.</p></div> : <>
        {!available && <div className="auth-unavailable" id={`${prefix}-availability`}>
          <h3>{signup ? "Signup unavailable" : "Login unavailable"}</h3>
          <p>{signup ? "Account creation is not available yet. No registration request will be sent." : "Sign-in is not available yet. No credentials will be sent."}</p>
        </div>}
        <form ref={formRef} className="auth-form" onSubmit={submit} noValidate aria-describedby={!available ? `${prefix}-availability` : undefined}>
          <p className="auth-required">All fields are required.</p>
          {signup && <p id={`${prefix}-password-help`} className="menu-helper">Use 15–128 characters for your password, up to 512 UTF-8 bytes. Spaces are allowed; no special character mix is required.</p>}
          <fieldset disabled={submitting} className={signup ? "auth-fields auth-fields-signup" : "auth-fields"}>
            {fields.map(({ name, label, type, autoComplete }) => {
              const props = {
                id: `${prefix}-${name}`, name, value: values[name], onChange: change, required: true,
                "aria-invalid": Boolean(errors[name]),
                "aria-describedby": [errors[name] ? `${prefix}-${name}-error` : '', signup && name === 'password' ? `${prefix}-password-help` : ''].filter(Boolean).join(' ') || undefined,
              };
              return <div className="auth-field" key={name}>
                <label htmlFor={`${prefix}-${name}`}>{label}</label>
                {type === "select" ? <select {...props}><option value="" disabled>Choose your campus</option>{CAMPUSES.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}</select>
                  : <input {...props} type={type} autoComplete={autoComplete} inputMode={type === "email" ? "email" : type === "tel" ? "tel" : undefined} autoCapitalize={type === "email" ? "none" : undefined} spellCheck={type === "email" || type === "password" ? false : undefined} />}
                {errors[name] && <p className="error-text" id={`${prefix}-${name}-error`} role="alert">{errors[name]}</p>}
              </div>;
            })}
          </fieldset>
          <button type="submit" className="auth-submit" disabled={!available || submitting || authPending}>{submitting ? "Submitting…" : !available ? signup ? "Signup unavailable" : "Login unavailable" : signup ? "Create account" : "Log in"}</button>
          <p className="auth-pending" role="status">{submitting ? "Submitting your request. Please wait." : ""}</p>
        </form>
        <p className="auth-role-explanation">{signup ? 'Restaurant onboarding and admin access are arranged by the platform. Public student signup cannot provision those roles.' : 'Your server-confirmed identity determines your destination and access. Restaurant and admin roles cannot be selected in this form.'}</p>
        {!signup && params.has('returnTo') && <p className="auth-role-explanation">A safe internal return page is remembered. Your cart remains in this browser. <Link to={requested.startsWith('/cart') || requested.startsWith('/browse') || requested.startsWith('/restaurant/') ? requested : '/browse'}>Continue public browsing</Link></p>}
        <p className="auth-switch">{signup ? "Already have an account? " : "New to KiloEats? "}<Link to={`${signup ? '/login' : '/signup'}${params.has('returnTo') ? `?returnTo=${encodeURIComponent(requested)}` : ''}`}>{signup ? "Log in" : "Student signup"}</Link></p>
        </>}
      </div>
    </section>
  );
};

AuthScreen.propTypes = {
  mode: (props) => !["signup", "login"].includes(props.mode) ? new Error("AuthScreen requires signup or login mode.") : null,
  service: (props) => props.service != null && (typeof props.service !== "object" || typeof props.service.available !== "boolean") ? new Error("AuthScreen service must declare its availability.") : null,
};

export default AuthScreen;
