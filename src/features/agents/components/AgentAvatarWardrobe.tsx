import type { AgentAvatarProfile } from "@/lib/avatars/profile";

export function AgentAvatarLongHair({ hair }: { hair: AgentAvatarProfile["hair"] }) {
  if (hair.style !== "bob" && hair.style !== "long") return null;

  const length = hair.style === "bob" ? 0.105 : 0.205;
  return (
    <>
      <mesh position={[0, 0.553, 0]} castShadow>
        <boxGeometry args={[0.18, 0.052, 0.158]} />
        <meshStandardMaterial color={hair.color} roughness={0.45} />
      </mesh>
      <mesh position={[0, 0.553 - length / 2, -0.07]} castShadow>
        <boxGeometry args={[0.174, length, 0.042]} />
        <meshStandardMaterial color={hair.color} roughness={0.45} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.084, 0.553 - length / 2, -0.003]} castShadow>
          <boxGeometry args={[0.032, length, 0.12]} />
          <meshStandardMaterial color={hair.color} roughness={0.45} />
        </mesh>
      ))}
    </>
  );
}

export function AgentAvatarSkirt({ clothing }: { clothing: AgentAvatarProfile["clothing"] }) {
  if (clothing.bottomStyle !== "skirt") return null;
  return (
    <mesh position={[0, 0.121, 0]} scale={[1, 1, 0.68]} castShadow>
      <cylinderGeometry args={[0.095, 0.126, 0.144, 8, 1]} />
      <meshStandardMaterial color={clothing.bottomColor} roughness={0.75} />
    </mesh>
  );
}
