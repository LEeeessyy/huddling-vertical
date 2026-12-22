import Landing from "./landing";
import "./geulit-ui.css";

const title = "글잇 | 읽은 만큼, 내 것이 될 수 있도록.";
const description = "놓친 맥락을 되찾고, 이해의 흐름을 이어가는 읽기 도구, 글잇.";
const images = ["https://huddling-vertical.vercel.app/geulit.png"];
export const metadata = {
  title, description,
  openGraph: { title, description, images, locale: "ko_KR" },
  twitter: { card: "summary_large_image", title, description, images }
};

export default function Home() {
  return <Landing />;
}
