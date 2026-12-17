"""Small CPU regression tests. Run from this directory with the CV sources on PYTHONPATH."""
import unittest
import torch
from multiview import MultiView, measure, distort


class MultiViewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.set_num_threads(2)
        torch.manual_seed(842)
        cls.net = MultiView().eval()

    def test_pairing_and_missing_target(self):
        z = torch.eye(8)
        good = measure(z,z)
        self.assertEqual(good["hits"],8)
        self.assertEqual(good["false_if_absent"],0)
        self.assertEqual(measure(z,z.roll(1,0),good["threshold"])["hits"],0)

    def test_graph_permutation_and_padding(self):
        x = torch.randint(1,29,(3,10,5))
        a = torch.randint(0,5,(3,10,10))
        p = torch.randperm(10)
        with torch.no_grad():
            original = self.net.structure(x,a)
            permuted = self.net.structure(x[:,p],a[:,p][:,:,p])
            padded = self.net.structure(torch.nn.functional.pad(x,(0,0,0,4)),
                                        torch.nn.functional.pad(a,(0,4,0,4)))
        torch.testing.assert_close(original,permuted)
        torch.testing.assert_close(original,padded)

    def test_simulated_scans_repeat(self):
        pixels = torch.rand(4,1,160,160)
        def render():
            return distort(pixels,torch.Generator().manual_seed(372))
        torch.testing.assert_close(render(),render())

    def test_three_branches_receive_gradients(self):
        net = self.net
        x = torch.randint(1,29,(4,10,5))
        a = torch.randint(0,5,(4,10,10))
        views = (net.image(torch.rand(4,1,160,160)),net.text(torch.randint(1,120,(4,20))),
                 net.structure(x,a))
        loss = net.objective(views,torch.randint(0,256,(4,256),dtype=torch.uint8),
                             torch.rand(4,8),torch.ones(8))
        loss.backward()
        self.assertTrue(all(p.grad is not None and torch.isfinite(p.grad).all() for p in net.parameters()))


if __name__=="__main__":
    unittest.main()
