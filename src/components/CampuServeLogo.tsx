export default function CampuServeLogo({ className }: { className: string }) {
  return (
    <img
      className={className}
      src={`${import.meta.env.BASE_URL}campuserve-logo.svg`}
      alt=""
      width={40}
      height={40}
    />
  );
}
