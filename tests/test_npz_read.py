"""python3 -m unittest discover -s tests

npz_read reads plain arrays with the standard library and refuses object (pickle) arrays.
The test writes its own small .npz files (no NumPy needed).
"""
import array
import io
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'tools'))
from npz_read import Npz  # noqa: E402


def npy(descr, shape, payload):
  header = repr({'descr': descr, 'fortran_order': False, 'shape': shape}).encode('latin1')
  pad = 16 - (10 + len(header) + 1) % 16
  header += b' ' * pad + b'\n'
  return b'\x93NUMPY\x01\x00' + len(header).to_bytes(2, 'little') + header + payload


class NpzReadTest(unittest.TestCase):

  def write(self, members):
    fd, path = tempfile.mkstemp(suffix='.npz')
    os.close(fd)
    self.addCleanup(os.remove, path)
    with zipfile.ZipFile(path, 'w') as z:
      for name, data in members.items():
        z.writestr(name + '.npy', data)
    return path

  def test_numeric_and_strings(self):
    floats = array.array('f', [1.5, -2.0, 3.25, 4.0, 5.0, 6.0])
    names = ''.join(n.ljust(3, '\x00') for n in ['ab', 'c']).encode('utf-32-le')
    path = self.write({'a': npy('<f4', (2, 3), floats.tobytes()), 'n': npy('<U3', (2,), names)})
    z = Npz(path)
    self.assertEqual(sorted(z.names()), ['a', 'n'])
    shape, values = z.numeric('a')
    self.assertEqual(shape, (2, 3))
    self.assertEqual(list(values), [1.5, -2.0, 3.25, 4.0, 5.0, 6.0])
    self.assertEqual(z.strings('n'), ['ab', 'c'])

  def test_refuses_object_arrays(self):
    path = self.write({'o': npy('|O', (1,), b'\x80\x04N.')})
    with self.assertRaises(ValueError):
      Npz(path).numeric('o')


if __name__ == '__main__':
  unittest.main()
