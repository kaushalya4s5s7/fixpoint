import { Composition } from "remotion";
import { FixpointDemo, totalFrames } from "./Video";

export const RemotionRoot: React.FC = () => (
  <Composition
    id="FixpointDemo"
    component={FixpointDemo}
    durationInFrames={totalFrames()}
    fps={30}
    width={1920}
    height={1080}
  />
);
