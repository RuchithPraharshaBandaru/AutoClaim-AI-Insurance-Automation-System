import { NavLink, Link } from 'react-router-dom';

export default function Navbar({ onLogoClick }) {
  return (
    <nav className="navbar">
      <Link
        to="/"
        onClick={() => onLogoClick?.()}
        className="navbar-brand"
        style={{ textDecoration: 'none', color: 'inherit' }}
      >
        <div className="navbar-logo">A</div>
        <div>
          <div className="navbar-title">AutoClaim AI</div>
          <div className="navbar-subtitle">OPD Adjudication Engine</div>
        </div>
      </Link>
      <div className="navbar-links">
        <NavLink
          to="/"
          className={({ isActive }) => `navbar-link ${isActive ? 'active' : ''}`}
        >
          Submit Claim
        </NavLink>
        <NavLink
          to="/dashboard"
          className={({ isActive }) => `navbar-link ${isActive ? 'active' : ''}`}
        >
          Dashboard
        </NavLink>
        <NavLink
          to="/policy"
          className={({ isActive }) => `navbar-link ${isActive ? 'active' : ''}`}
        >
          Policy
        </NavLink>
      </div>
    </nav>
  );
}
