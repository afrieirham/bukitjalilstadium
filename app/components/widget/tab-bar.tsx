export function TabIcon({ name }: { name: "map" | "sections" | "share" }) {
  if (name === "map") {
    return (
      <svg
        viewBox="0 0 22 22"
        width="21"
        height="21"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        <path d="m3 6.5 5-2 6 2 5-2v11l-5 2-6-2-5 2z" strokeLinejoin="round" />
        <path d="M8 4.5v11M14 6.5v11" />
      </svg>
    );
  }
  if (name === "sections") {
    return (
      <svg
        viewBox="0 0 22 22"
        width="21"
        height="21"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        <path d="M4 6h14M4 11h14M4 16h14" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 22 22"
      width="21"
      height="21"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path
        d="M11 15V4.5M7.5 7.5 11 4l3.5 3.5M4.5 13v4.5h13V13"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
