// src/KPIcard.jsx
export default function KPIcard({ title, value }) {
  return (
    <div className="kpiCard">
      <h3>{title}</h3>
      <p>{value}</p>
    </div>
  );
}